#!/usr/bin/env bash
# Cria (ou reaproveita) na Oracle Cloud um servidor gratuito do relay TURN.
#   criar.sh                o principal (meet-relay)
#   criar.sh meet-relay-2   a reserva, na mesma rede e em outro grupo de máquinas físicas
# Pode rodar de novo: o que já existe é mantido, e o SSH é liberado para o seu IP atual.
# Pré-requisitos: OCI CLI configurada (`oci setup bootstrap`) e jq. Não contém segredos.
set -euo pipefail
export MSYS_NO_PATHCONV=1 SUPPRESS_LABEL_WARNING=True

NOME=meet-relay            # compartimento e rede, comuns aos dois
SERVIDOR=${1:-$NOME}       # máquina e endereço
[[ $SERVIDOR =~ ^meet-relay(-2)?$ ]]
REDE=10.20.0.0/24
PORTAS_MIN=49160   # faixa UDP por onde a mídia é retransmitida
PORTAS_MAX=50159
CHAVE="$HOME/.ssh/meet_relay"
CONFIG="$HOME/.oci/config"

# A CLI do Windows devolve \r no fim das linhas.
o() { oci "$@" | tr -d '\r'; }
TENANCY=$(tr -d '\r' < "$CONFIG" | sed -n 's/^tenancy *= *//p' | head -1)

# id_de <nome> <comando de listagem...>: OCID do recurso ativo com esse nome, ou vazio.
id_de() {
  local nome=$1; shift
  o "$@" --all | jq -rs --arg n "$nome" \
    '[.[0].data[]? | select((."display-name" // .name) == $n and (."lifecycle-state" | IN("TERMINATED","TERMINATING","DELETED","DELETING") | not))][0].id // empty'
}

if [ ! -f "$CHAVE" ]; then
  mkdir -p "$HOME/.ssh"
  ssh-keygen -q -t ed25519 -N "" -C "$NOME" -f "$CHAVE"
fi

echo "1/6 compartimento"
COMP=$(id_de "$NOME" iam compartment list -c "$TENANCY")
if [ -z "$COMP" ]; then
  COMP=$(o iam compartment create -c "$TENANCY" --name "$NOME" --description "Relay TURN do Meet App" \
    --wait-for-state ACTIVE | jq -r .data.id)
  sleep 20 # a permissão no compartimento novo demora a valer
fi

echo "2/6 rede"
VCN=$(id_de "$NOME" network vcn list -c "$COMP")
[ -n "$VCN" ] || VCN=$(o network vcn create -c "$COMP" --display-name "$NOME" --cidr-blocks "[\"$REDE\"]" \
  --wait-for-state AVAILABLE | jq -r .data.id)
IGW=$(id_de "$NOME" network internet-gateway list -c "$COMP" --vcn-id "$VCN")
[ -n "$IGW" ] || IGW=$(o network internet-gateway create -c "$COMP" --vcn-id "$VCN" --display-name "$NOME" \
  --is-enabled true --wait-for-state AVAILABLE | jq -r .data.id)
VCN_JSON=$(o network vcn get --vcn-id "$VCN")
ROTAS=$(jq -r '.data."default-route-table-id"' <<< "$VCN_JSON")
REGRAS=$(jq -r '.data."default-security-list-id"' <<< "$VCN_JSON")
o network route-table update --rt-id "$ROTAS" --force --route-rules \
  "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]" > /dev/null

echo "3/6 portas (SSH só para o seu IP atual)"
MEU_IP=$(curl -4 -fsS --max-time 15 https://checkip.amazonaws.com | tr -d '\r\n')
[[ $MEU_IP =~ ^[0-9.]+$ ]]
ENTRADA=$(jq -nc --arg ip "$MEU_IP/32" --argjson a $PORTAS_MIN --argjson b $PORTAS_MAX '
  def r($proto; $origem; $min; $max):
    {protocol: $proto, source: $origem, isStateless: false}
    + {(if $proto == "6" then "tcpOptions" else "udpOptions" end): {destinationPortRange: {min: $min, max: $max}}};
  [ r("6"; $ip; 22; 22),
    r("6"; "0.0.0.0/0"; 3478; 3478), r("17"; "0.0.0.0/0"; 3478; 3478),
    r("6"; "0.0.0.0/0"; 443; 443),   r("17"; "0.0.0.0/0"; 443; 443),
    r("17"; "0.0.0.0/0"; $a; $b),
    # Modo turma (instalar-livekit.sh): certificado, entrada e mídia.
    r("6"; "0.0.0.0/0"; 80; 80), r("6"; "0.0.0.0/0"; 8443; 8443),
    r("6"; "0.0.0.0/0"; 7881; 7881), r("17"; "0.0.0.0/0"; 7882; 7882),
    {protocol: "1", source: "0.0.0.0/0", isStateless: false, icmpOptions: {type: 3, code: 4}} ]')
o network security-list update --security-list-id "$REGRAS" --force \
  --ingress-security-rules "$ENTRADA" > /dev/null

echo "4/6 sub-rede"
SUB=$(id_de "$NOME" network subnet list -c "$COMP" --vcn-id "$VCN")
[ -n "$SUB" ] || SUB=$(o network subnet create -c "$COMP" --vcn-id "$VCN" --display-name "$NOME" \
  --cidr-block "$REDE" --wait-for-state AVAILABLE | jq -r .data.id)

echo "5/6 servidor"
VM=$(id_de "$SERVIDOR" compute instance list -c "$COMP")
if [ -z "$VM" ]; then
  AD=$(o iam availability-domain list -c "$TENANCY" | jq -r '.data[0].name')
  # Micro: são duas gratuitas para sempre. A cota da ARM fica para o servidor da turma.
  FORMATO=VM.Standard.E2.1.Micro
  IMAGEM=$(o compute image list -c "$TENANCY" --operating-system "Canonical Ubuntu" \
    --operating-system-version "24.04" --shape "$FORMATO" --sort-by TIMECREATED --sort-order DESC \
    --limit 1 | jq -r '.data[0].id')
  # Longe da outra: defeito num grupo de máquinas físicas não derruba as duas. Sem vaga
  # em nenhum outro grupo, fica no mesmo (ainda protege de falha da máquina e de reinício).
  OCUPADO=$(o compute instance list -c "$COMP" --all | jq -rs '[.[0].data[]? | select(."lifecycle-state" == "RUNNING")][0]."fault-domain" // empty')
  for LUGAR in $(printf 'FAULT-DOMAIN-%s\n' 1 2 3 | grep -vx "${OCUPADO:-nenhum}") $OCUPADO; do
    for VEZ in 1 2 3; do
      echo "   tentando $LUGAR"
      RESPOSTA=$(o compute instance launch -c "$COMP" --availability-domain "$AD" --fault-domain "$LUGAR" --display-name "$SERVIDOR" \
        --shape "$FORMATO" --image-id "$IMAGEM" --subnet-id "$SUB" --assign-public-ip false \
        --ssh-authorized-keys-file "$(cygpath -m "$CHAVE.pub" 2>/dev/null || echo "$CHAVE.pub")" \
        --instance-options '{"areLegacyImdsEndpointsDisabled": true}' \
        --wait-for-state RUNNING --max-wait-seconds 240 --no-retry 2>&1) && break 2
      if grep -q "TooManyRequests" <<< "$RESPOSTA"; then
        echo "   a Oracle pediu para esperar"; sleep 100
      elif grep -qi "capacity" <<< "$RESPOSTA"; then
        echo "   sem vaga"; break
      else
        echo "$RESPOSTA"; exit 1
      fi
    done
  done
  VM=$(id_de "$SERVIDOR" compute instance list -c "$COMP")
fi
[ -n "$VM" ] || { echo "Sem vaga gratuita agora. Rode de novo mais tarde."; exit 3; }

echo "6/6 endereço fixo"
VNIC=$(o compute vnic-attachment list -c "$COMP" --instance-id "$VM" | jq -r '.data[0]."vnic-id"')
IP_INTERNO=$(o network private-ip list --vnic-id "$VNIC" | jq -r '.data[0].id')
IPFIXO=$(id_de "$SERVIDOR" network public-ip list -c "$COMP" --scope REGION --lifetime RESERVED)
if [ -z "$IPFIXO" ]; then
  o network public-ip create -c "$COMP" --lifetime RESERVED --display-name "$SERVIDOR" \
    --private-ip-id "$IP_INTERNO" --wait-for-state ASSIGNED > /dev/null
fi

FORMATO=$(o compute instance get --instance-id "$VM" | jq -r '.data.shape')
IP=$(o network public-ip list -c "$COMP" --scope REGION --lifetime RESERVED --all | jq -r --arg n "$SERVIDOR" \
  '[.data[] | select(."display-name" == $n)][0]."ip-address"')
echo "pronto: $FORMATO em $IP"
echo "$IP" > "$HOME/.oci/$SERVIDOR.ip"
