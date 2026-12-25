#!/usr/bin/env bash
# Deixa o servidor pequeno pedindo a máquina ARM gratuita (2 OCPU, 12 GB) até sair vaga.
# Rode depois de criar.sh. Pode rodar de novo. `pedir-a1.sh estado` mostra como está;
# `pedir-a1.sh encerrar` para os pedidos e retira a permissão.
set -euo pipefail
export MSYS_NO_PATHCONV=1 SUPPRESS_LABEL_WARNING=True

NOME=meet-relay
GRUPO=meet-pedir-a1
IP=$(tr -d '\r\n' < "$HOME/.oci/meet-relay.ip")
TENANCY=$(tr -d '\r' < "$HOME/.oci/config" | sed -n 's/^tenancy *= *//p' | head -1)
o() { oci "$@" | tr -d '\r'; }
servidor() { ssh -i "$HOME/.ssh/meet_relay" -o BatchMode=yes -o ConnectTimeout=15 "ubuntu@$IP" "$@"; }
achar() { jq -rs --arg n "$1" '[.[0].data[]? | select((."display-name" // .name) == $n and (."lifecycle-state" | IN("TERMINATED","DELETED") | not))][0].id // empty'; }

if [ "${1:-}" = estado ]; then
  servidor 'sudo cat /var/lib/pedir-a1/estado.json; echo; systemctl list-timers pedir-a1.timer --no-pager | head -2'
  exit
fi
if [ "${1:-}" = encerrar ]; then
  servidor 'sudo systemctl disable --now pedir-a1.timer' || true
  P=$(o iam policy list -c "$TENANCY" --all | achar "$GRUPO")
  [ -z "$P" ] || o iam policy delete --policy-id "$P" --force
  G=$(o iam dynamic-group list -c "$TENANCY" --all | achar "$GRUPO")
  [ -z "$G" ] || o iam dynamic-group delete --dynamic-group-id "$G" --force
  exit
fi

COMP=$(o iam compartment list -c "$TENANCY" --all | achar "$NOME")
VM=$(o compute instance list -c "$COMP" --all | achar "$NOME")
SUB=$(o network subnet list -c "$COMP" --all | achar "$NOME")
AD=$(o iam availability-domain list -c "$TENANCY" | jq -r '.data[0].name')
IMAGEM=$(o compute image list -c "$TENANCY" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" \
  --shape VM.Standard.A1.Flex --sort-by TIMECREATED --sort-order DESC --limit 1 | jq -r '.data[0].id')
[ -n "$COMP" ] && [ -n "$VM" ] && [ -n "$SUB" ] && [ -n "$IMAGEM" ]

echo "1/3 permissão: só esta máquina, só neste compartimento"
G=$(o iam dynamic-group list -c "$TENANCY" --all | achar "$GRUPO")
[ -n "$G" ] || o iam dynamic-group create --name "$GRUPO" --description "Pede a maquina ARM gratuita" \
  --matching-rule "ANY {instance.id = '$VM'}" --wait-for-state ACTIVE > /dev/null
P=$(o iam policy list -c "$TENANCY" --all | achar "$GRUPO")
# Só criar e listar: não pode alterar, desligar nem apagar máquina. Limitar por
# request.operation não serve: a Oracle recusa o próprio pedido (404).
PODE="Allow dynamic-group $GRUPO to" EM="in compartment $NOME"
REGRAS=$(jq -nc '$ARGS.positional' --args \
  "$PODE manage instances $EM where any {request.permission = 'INSTANCE_CREATE', request.permission = 'INSTANCE_INSPECT', request.permission = 'INSTANCE_READ'}" \
  "$PODE read instance-images $EM" "$PODE use subnets $EM" "$PODE use vnics $EM")
if [ -n "$P" ]; then
  o iam policy update --policy-id "$P" --statements "$REGRAS" --version-date "" --force > /dev/null
else
  o iam policy create -c "$TENANCY" --name "$GRUPO" --description "Pede a maquina ARM gratuita" \
    --statements "$REGRAS" --wait-for-state ACTIVE > /dev/null
fi

echo "2/3 instalação no servidor"
AQUI=$(cd "$(dirname "$0")" && pwd)
servidor 'sudo mkdir -p /var/lib/pedir-a1 && sudo tee /var/lib/pedir-a1/pedir.py > /dev/null' < "$AQUI/pedir-a1.py"
jq -n --arg c "$COMP" --arg s "$SUB" --arg a "$AD" --arg i "$IMAGEM" --arg k "$(cat "$HOME/.ssh/meet_relay.pub")" \
  '{name:"meet-turma", shape:"VM.Standard.A1.Flex", ocpus:2, memory:12, compartment:$c, subnet:$s, ad:$a, image:$i, ssh:$k}' |
  servidor 'sudo tee /var/lib/pedir-a1/config.json > /dev/null'
servidor 'sudo bash -s' <<'REMOTO'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
[ -x /opt/oci/bin/python ] || { apt-get -qq update; apt-get -qq -y install python3-venv > /dev/null; python3 -m venv /opt/oci; }
/opt/oci/bin/pip -q install oci
cat > /etc/systemd/system/pedir-a1.service <<'U'
[Unit]
Description=Pede a maquina ARM gratuita
After=network-online.target
[Service]
Type=oneshot
ExecStart=/opt/oci/bin/python /var/lib/pedir-a1/pedir.py
TimeoutStartSec=120
Nice=19
U
cat > /etc/systemd/system/pedir-a1.timer <<'U'
[Unit]
Description=Um pedido a cada 5 a 7 minutos
[Timer]
OnBootSec=2min
OnUnitInactiveSec=5min
RandomizedDelaySec=2min
[Install]
WantedBy=timers.target
U
systemctl daemon-reload
systemctl enable -q --now pedir-a1.timer
REMOTO

echo "3/3 primeiro pedido"
servidor 'sudo systemctl start pedir-a1.service; sudo journalctl -u pedir-a1.service -n 6 --no-pager -o cat; systemctl list-timers pedir-a1.timer --no-pager | head -2'
