#!/usr/bin/env bash
# Instala o LiveKit (servidor de mídia do modo turma) num servidor criado por criar.sh.
# Pode rodar de novo. Convive com o coturn, que usa 3478 e 443.
#   instalar-livekit.sh meet-relay-2
# O certificado é do Let's Encrypt para o próprio número IP: dispensa domínio. Vale 6
# dias e o Caddy renova sozinho pela porta 80.
# A chave nasce em ~/.oci/meet-livekit.secret, neste PC, e vai pela conexão SSH.
set -euo pipefail

SERVIDOR=${1:?diga o servidor, por exemplo meet-relay-2}
IP=$(tr -d '\r\n' < "$HOME/.oci/$SERVIDOR.ip")
TURN_IP=$(tr -d '\r\n' < "$HOME/.oci/meet-relay.ip")
SEGREDO="$HOME/.oci/meet-livekit.secret"
[ -s "$SEGREDO" ] || (umask 077; openssl rand -hex 32 | tr -d '\r\n' > "$SEGREDO")

remoto=$(cat <<'REMOTO'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
IFS= read -r SEGREDO
IFS= read -r TURN_SEGREDO
[ ${#SEGREDO} -eq 64 ] && [ ${#TURN_SEGREDO} -eq 64 ]
IP=$1 TURN_IP=$2
LK=1.14.1 CADDY=2.11.9
case $(uname -m) in
  x86_64) ARQ=amd64
    LK_SHA=29343c0fec9fd0ef87e68fd339eb7aae4b8c9c22217db7b5695bb0290f91eb54
    CADDY_SHA=5b8cb7faf8726a2028ad96a66e54e6e81e8f361bc6175e5d22bbd997cc5177fb ;;
  aarch64) ARQ=arm64
    LK_SHA=b1c0e69aee187f43b31bf819abd269458a1d592cea10a6b2e7b839739740d21b
    CADDY_SHA=5e377cff994fc9362a6fcf695c53f226cfca3a3ef85bd3a3687cf252d6310165 ;;
esac

# Medido em 25/12/2026 (carga-turma.sh): os 50 Mbps da Micro servem bem 8 alunos e 2
# professores; com 12 alunos a imagem já piora. Melhor recusar o 11º do que estragar a aula.
[ "$ARQ" = arm64 ] && PESSOAS=45 || PESSOAS=10

# baixa <endereço> <sha256> <programa>: só instala o que bate com a assinatura publicada.
baixa() {
  local d; d=$(mktemp -d)
  curl -fsSL --retry 3 -o "$d/p.tgz" "$1"
  echo "$2  $d/p.tgz" | sha256sum -c --quiet
  tar -xzf "$d/p.tgz" -C "$d"
  install -m 755 "$d/$3" "/usr/local/bin/$3"
  rm -rf "$d"
}
/usr/local/bin/livekit-server --version 2> /dev/null | grep -q "$LK" ||
  baixa "https://github.com/livekit/livekit/releases/download/v$LK/livekit_${LK}_linux_$ARQ.tar.gz" $LK_SHA livekit-server
/usr/local/bin/caddy version 2> /dev/null | grep -q "$CADDY" ||
  baixa "https://github.com/caddyserver/caddy/releases/download/v$CADDY/caddy_${CADDY}_linux_$ARQ.tar.gz" $CADDY_SHA caddy

id livekit > /dev/null 2>&1 || useradd --system --home-dir /var/lib/livekit --create-home --shell /usr/sbin/nologin livekit
id caddy > /dev/null 2>&1 || useradd --system --home-dir /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
mkdir -p /etc/livekit /etc/caddy
umask 027
cat > /etc/livekit/livekit.yaml <<CONF
port: 7880
bind_addresses: ["127.0.0.1"]
rtc:
  use_external_ip: false
  node_ip: $IP
  udp_port: 7882
  tcp_port: 7881
  # Rede que só deixa passar "site": o aluno chega pelo relay próprio, na porta 443.
  turn_servers:
    - {host: $TURN_IP, port: 443, protocol: tcp, secret: "$TURN_SEGREDO", ttl: 43200}
room:
  auto_create: true
  empty_timeout: 300
  departure_timeout: 60
  max_participants: $PESSOAS
keys:
  meetapp: "$SEGREDO"
# A cada entrada, o app confere se o aluno foi travado, removido ou se a aula acabou.
webhook:
  api_key: meetapp
  urls: ["https://meet2026.vercel.app/api/turma/aviso"]
# Quem o professor remover não volta com a mesma entrada.
token_revocation:
  enabled: true
  ttl: 12h
logging:
  level: warn
CONF
chown root:livekit /etc/livekit /etc/livekit/livekit.yaml

# O navegador não diz o nome do site quando o endereço é um número: default_sni responde por ele.
cat > /etc/caddy/Caddyfile <<CONF
{
	admin off
	default_sni $IP
	auto_https disable_redirects
}
https://$IP:8443 {
	tls {
		issuer acme {
			profile shortlived
			disable_tlsalpn_challenge
		}
	}
	reverse_proxy 127.0.0.1:7880
}
CONF
chown root:caddy /etc/caddy /etc/caddy/Caddyfile

cat > /etc/systemd/system/livekit.service <<'U'
[Unit]
Description=LiveKit (modo turma)
After=network-online.target
Wants=network-online.target
[Service]
User=livekit
ExecStart=/usr/local/bin/livekit-server --config /etc/livekit/livekit.yaml
Restart=always
RestartSec=2
LimitNOFILE=65535
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
[Install]
WantedBy=multi-user.target
U
cat > /etc/systemd/system/caddy.service <<'U'
[Unit]
Description=Caddy (certificado do modo turma)
After=network-online.target
Wants=network-online.target
[Service]
User=caddy
Environment=HOME=/var/lib/caddy
ExecStart=/usr/local/bin/caddy run --config /etc/caddy/Caddyfile
Restart=always
RestartSec=5
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/caddy
PrivateTmp=true
[Install]
WantedBy=multi-user.target
U

abre() { iptables -C INPUT "$@" -j ACCEPT 2> /dev/null || iptables -I INPUT 1 "$@" -j ACCEPT; }
abre -p tcp --dport 80
abre -p tcp --dport 8443
abre -p tcp --dport 7881
abre -p udp --dport 7882
netfilter-persistent save > /dev/null 2>&1
# Espaço para rajadas de vídeo de uma turma inteira.
printf 'net.core.rmem_max=5000000\nnet.core.wmem_max=5000000\n' > /etc/sysctl.d/60-livekit.conf
sysctl -q --system > /dev/null

systemctl daemon-reload
systemctl enable -q livekit caddy
systemctl restart livekit caddy
sleep 15
systemctl is-active livekit caddy
journalctl -u caddy -n 40 --no-pager -o cat | grep -iE 'obtained|error' | tail -3 || true
free -m | awk 'NR==2 {printf "memoria: %d de %d MB em uso\n", $3, $2}'
REMOTO
)

{ cat "$SEGREDO"; echo; cat "$HOME/.oci/meet-relay.secret"; echo; } |
  ssh -i "$HOME/.ssh/meet_relay" -o BatchMode=yes -o ConnectTimeout=15 "ubuntu@$IP" \
  "sudo bash -c $(printf %q "$remoto") livekit $IP $TURN_IP"
echo "pronto: wss://$IP:8443"
