#!/usr/bin/env bash
# Teste de carga do modo turma, em degraus, com alunos falsos rodando na nuvem.
#   carga-turma.sh <servidor da turma> <de onde sai a carga> 4 8 12
# Cada aluno manda a câmera e recebe a turma, o professor e a tela. Mede processador,
# rede e perda no servidor da turma. Recusa rodar se houver mídia passando em qualquer um.
set -euo pipefail
ALVO=${1:?servidor da turma} ORIGEM=${2:?de onde sai a carga}; shift 2
ip() { tr -d '\r\n' < "$HOME/.oci/$1.ip"; }
IP_ALVO=$(ip "$ALVO") IP_ORIGEM=$(ip "$ORIGEM")
no() { local h=$1; shift; ssh -i "$HOME/.ssh/meet_relay" -o BatchMode=yes -o ConnectTimeout=15 "ubuntu@$h" "$@"; }

# Bytes, pacotes, processador ocupado, roubado pelo hospedeiro e total, desde que ligou.
FOTO='I=$(ip -o -4 route show default | awk "{print \$5}"); S=/sys/class/net/$I/statistics; echo $(cat $S/tx_bytes $S/rx_bytes $S/tx_packets $S/tx_dropped) $(awk "/^cpu /{print \$2+\$3+\$4+\$7+\$8, \$9, \$2+\$3+\$4+\$5+\$6+\$7+\$8+\$9}" /proc/stat) $(date +%s%3N)'
for h in "$IP_ALVO" "$IP_ORIGEM"; do
  a=$(no "$h" "$FOTO"); sleep 4; b=$(no "$h" "$FOTO")
  [ $(( $(cut -d' ' -f1 <<< "$b") - $(cut -d' ' -f1 <<< "$a") )) -lt 60000 ] || { echo "$h está em uso agora: teste não feito."; exit 2; }
done

no "$IP_ORIGEM" 'command -v lk > /dev/null || {
  set -e; V=$(curl -fsSL https://api.github.com/repos/livekit/livekit-cli/releases/latest | jq -r .tag_name)
  A=$(uname -m | sed "s/x86_64/amd64/;s/aarch64/arm64/"); F=lk_${V#v}_linux_$A.tar.gz; D=$(mktemp -d)
  B=https://github.com/livekit/livekit-cli/releases/download/$V
  curl -fsSL -o "$D/$F" "$B/$F"; curl -fsSL -o "$D/s" "$B/checksums.txt"
  (cd "$D" && grep " $F\$" s | sha256sum -c --quiet); tar -xzf "$D/$F" -C "$D"; sudo install -m 755 "$D/lk" /usr/local/bin/lk; rm -rf "$D"; }'

for N in "$@"; do
  # Dois grupos na mesma sala: professor (câmera em 720p) e alunos (câmera em 180p).
  # A chave vai pela entrada, nunca por argumento.
  no "$IP_ORIGEM" "read -r LIVEKIT_API_SECRET; export LIVEKIT_API_SECRET LIVEKIT_API_KEY=meetapp LIVEKIT_URL=wss://$IP_ALVO:8443
    export LIVEKIT_LEGACY_AUTH=1; ulimit -n 65535 2> /dev/null || true
    timeout 75 lk perf load-test --room carga --duration 45s --video-publishers 2 --video-resolution high --no-simulcast --audio-publishers 1 > /tmp/prof.log 2>&1 &
    timeout 75 lk perf load-test --room carga --duration 45s --video-publishers $N --video-resolution low --no-simulcast --subscribers $N --num-per-second 4 > /tmp/alunos.log 2>&1
    wait || true" < <(cat "$HOME/.oci/meet-livekit.secret"; echo) &
  sleep 25
  a=$(no "$IP_ALVO" "$FOTO"); oa=$(no "$IP_ORIGEM" "$FOTO"); sleep 12; b=$(no "$IP_ALVO" "$FOTO"); ob=$(no "$IP_ORIGEM" "$FOTO")
  wait
  echo "== $N alunos + 2 vídeos grandes"
  for par in "servidor|$a|$b" "origem|$oa|$ob"; do
    IFS='|' read -r quem x y <<< "$par"
    awk -v q="$quem" -v a="$x" -v b="$y" 'BEGIN { split(a, p, " "); split(b, n, " "); s = (n[8] - p[8]) / 1000; t = n[7] - p[7]
      printf "%-8s saída %.1f Mbps | entrada %.1f Mbps | %d pacotes/s | processador %.0f%% (hospedeiro segurou %.0f%%)\n", q, (n[1]-p[1])*8/s/1e6, (n[2]-p[2])*8/s/1e6, (n[3]-p[3])/s, (n[5]-p[5])/t*100, (n[6]-p[6])/t*100 }'
  done
  no "$IP_ORIGEM" 'tail -n 14 /tmp/alunos.log; tail -n 3 /tmp/prof.log'
done
