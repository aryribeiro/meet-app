// Índice do MP4 gravado: arquivo em pedaços (como o do navegador) sai com duração e tabelas certas.
// Precisa do ffmpeg/ffprobe. ARQUIVO=gravacao.mp4 confere também uma gravação de verdade (só leitura);
// SAIDA=novo.mp4 guarda a versão com índice.
import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, summary } from "./_helpers.mjs";
import { Mp4Index } from "../src/lib/shared/mp4.ts";

const dir = mkdtempSync(join(tmpdir(), "mp4-"));
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const packets = (file) => run("ffprobe", ["-v", "error", "-show_entries", "packet=stream_index,pts_time,size,flags,data_hash", "-show_data_hash", "md5", "-of", "csv=p=0", file]).trim().split(/\r?\n/).sort().join("\n");
const boxes = (file) => {
  const fd = openSync(file, "r");
  const out = [];
  const h = Buffer.alloc(16);
  for (let at = 0; readSync(fd, h, 0, 16, at) >= 8; ) {
    const n = h.readUInt32BE(0) === 1 ? Number(h.readBigUInt64BE(8)) : h.readUInt32BE(0);
    out.push(h.toString("latin1", 4, 8));
    at += n;
  }
  closeSync(fd);
  return out.join();
};
/** Lê em pedaços de `step` bytes e escreve o arquivo com índice. */
function repair(from, to, step) {
  const index = new Mp4Index();
  const [a, b] = [openSync(from, "r"), openSync(to, "w")];
  const part = Buffer.alloc(step);
  let size = 0;
  for (let n; (n = readSync(a, part, 0, step, size)) > 0; size += n) {
    index.feed(part.subarray(0, n));
    writeSync(b, part, 0, n, size);
  }
  const end = index.finish();
  if (end) {
    writeSync(b, end.index, 0, end.index.length, size);
    writeSync(b, end.header, 0, end.header.length, end.at);
  }
  closeSync(a);
  closeSync(b);
  return end;
}

const made = join(dir, "pedacos.mp4");
// O som entra 0,5 s depois: a espera precisa ser mantida.
run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=6", "-itsoffset", "0.5", "-f", "lavfi", "-i", "sine=duration=5:sample_rate=48000",
  "-c:v", "libx264", "-bf", "0", "-g", "60", "-c:a", "aac", "-movflags", "empty_moov+frag_keyframe+default_base_moof+delay_moov", "-use_editlist", "0", made]);
const whole = join(dir, "inteiro.mp4");
for (const step of [7, 1000, 1 << 20]) {
  repair(made, whole, step);
  check(`em partes de ${step} bytes: mesmos quadros e mesmo som, um a um`, packets(whole) === packets(made));
}
check("fica como um MP4 comum: um bloco de mídia e o índice", boxes(whole) === "ftyp,mdat,moov", boxes(whole));
const seconds = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", whole]));
check("com a duração", Math.abs(seconds - 6) < 0.1, String(seconds));
const counted = run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=nb_frames,avg_frame_rate", "-of", "csv=p=0", whole]).trim();
check("e os quadros por segundo", counted === "30/1,180", counted);

const bytes = readFileSync(made);
const index = new Mp4Index();
index.feed(bytes);
const end = index.finish();
check("salvamento parcial: o cabeçalho original volta igual", Buffer.from(end.original).equals(bytes.subarray(end.at, end.at + end.original.length)));
for (const [label, junk] of [["não é MP4", Buffer.from("isto não é um vídeo, só um texto qualquer")], ["só o começo", bytes.subarray(0, 60)], ["vazio", Buffer.alloc(0)], ["tamanho falso", Buffer.from("0000000400000000", "hex")]]) {
  const other = new Mp4Index();
  other.feed(junk);
  check(`${label}: não inventa índice`, other.finish() === null);
}

if (process.env.ARQUIVO) {
  const out = process.env.SAIDA ?? join(dir, "real.mp4");
  const t = Date.now();
  const e = repair(process.env.ARQUIVO, out, 2_000_000);
  console.log(`  índice de ${Math.round((e?.index.length ?? 0) / 1024)} KB, ${Date.now() - t} ms`);
  check("gravação real: mesmos quadros e mesmo som, um a um", packets(out) === packets(process.env.ARQUIVO));
}
rmSync(dir, { recursive: true, force: true });
summary("Índice do MP4");
