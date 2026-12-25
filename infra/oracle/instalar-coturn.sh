#!/usr/bin/env bash
# Instala e configura o coturn num servidor criado por criar.sh. Pode rodar de novo.
#   instalar-coturn.sh [meet-relay-2]   (sem argumento: o principal; o segredo é o mesmo nos dois)
# O segredo nasce em ~/.oci/meet-relay.secret, neste PC, e vai pela conexão SSH
# (nunca por argumento, metadado da nuvem ou repositório).
set -euo pipefail

SERVIDOR=${1:-meet-relay}
IP=$(tr -d '\r\n' < "$HOME/.oci/$SERVIDOR.ip")
SEGREDO="$HOME/.oci/meet-relay.secret"
[ -s "$SEGREDO" ] || (umask 077; openssl rand -hex 32 | tr -d '\r\n' > "$SEGREDO")

remoto=$(cat <<'REMOTO'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
IFS= read -r SEGREDO || true
[ ${#SEGREDO} -eq 64 ]
IP=$1
INTERNO=$(ip -4 route get 1.1.1.1 | grep -oP 'src \K\S+')

cloud-init status --wait > /dev/null || true
apt-get -o DPkg::Lock::Timeout=120 -qq update
apt-get -o DPkg::Lock::Timeout=120 -qq -y install coturn iptables-persistent unattended-upgrades > /dev/null

umask 027
cat > /etc/turnserver.conf <<CONF
listening-port=3478
listening-ip=$INTERNO
relay-ip=$INTERNO
external-ip=$IP/$INTERNO
min-port=49160
max-port=50159
realm=meet-relay
fingerprint
# Credenciais temporárias: o app assina usuário+validade com o segredo.
use-auth-secret
static-auth-secret=$SEGREDO
stale-nonce=600
user-quota=40
total-quota=200
# Só mídia: nada de TCP para terceiros, terminal de controle ou TLS local.
no-tcp-relay
no-cli
no-tls
no-dtls
no-multicast-peers
no-rfc5780
no-stun-backward-compatibility
response-origin-only-with-rfc5780
# O relay não alcança redes internas nem o serviço de metadados da nuvem.
# Exceção: ele mesmo, quando os dois participantes usam o relay.
allowed-peer-ip=$INTERNO
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
syslog
CONF
chgrp turnserver /etc/turnserver.conf
chmod 640 /etc/turnserver.conf

# Firewall da própria máquina (a imagem da Oracle recusa tudo menos SSH).
abre() { iptables -C INPUT "$@" -j ACCEPT 2> /dev/null || iptables -I INPUT 1 "$@" -j ACCEPT; }
abre -p tcp --dport 3478
abre -p udp --dport 3478
abre -p udp --dport 49160:50159
# 443 atravessa redes que só deixam passar "site": entrega na mesma porta 3478.
for p in tcp udp; do
  iptables -t nat -C PREROUTING -p $p --dport 443 -j REDIRECT --to-ports 3478 2> /dev/null ||
    iptables -t nat -A PREROUTING -p $p --dport 443 -j REDIRECT --to-ports 3478
done
# O relay fala com a própria máquina só na faixa de mídia, nunca com outros serviços dela.
SO_MIDIA=(-d "$INTERNO" -p udp --sport 49160:50159 ! --dport 49160:50159 -j REJECT)
iptables -C OUTPUT "${SO_MIDIA[@]}" 2> /dev/null || iptables -I OUTPUT 1 "${SO_MIDIA[@]}"
systemctl mask -q --now rpcbind.socket rpcbind.service 2> /dev/null || true
netfilter-persistent save > /dev/null 2>&1

# Correções de segurança sozinhas; se pedirem reinício, às 4h de Brasília.
cat > /etc/apt/apt.conf.d/52meet-relay <<'APT'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "07:00";
APT

systemctl enable -q coturn
systemctl restart coturn
sleep 2
systemctl is-active coturn
ss -lntuH 'sport = :3478' | awk '{print $1, $5}' | sort -u
free -m | awk 'NR==2 {printf "memoria: %d de %d MB em uso\n", $3, $2}'
REMOTO
)

{ cat "$SEGREDO"; echo; } | ssh -i "$HOME/.ssh/meet_relay" -o BatchMode=yes -o ConnectTimeout=15 \
  -o StrictHostKeyChecking=accept-new "ubuntu@$IP" "sudo bash -c $(printf %q "$remoto") coturn $IP"
