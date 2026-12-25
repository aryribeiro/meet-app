// Constantes compartilhadas entre servidor e cliente.
// Limiares e TTLs definidos ANTES do código, conforme o contrato (PROMPT.md, emenda 3).

/** Intervalo do polling de sinalização (ms). */
export const POLL_INTERVAL_MS = 1000;

/** Espera longa (ninguém entrou, ou reconexão demorada): depois de POLL_SLOW_AFTER_MS
 *  o polling fica mais espaçado, para não gastar o free tier. Ele NUNCA desiste
 *  sozinho: quem encerra a reunião são as pessoas. */
export const POLL_SLOW_AFTER_MS = 2 * 60 * 1000;
export const POLL_SLOW_INTERVAL_MS = 3000;

/** Convite que ninguém usou: vale 1 hora desde a criação da sala, por segurança. */
export const ROOM_WAIT_MS = 60 * 60 * 1000;

/** Vida de uma sala com convidado que ninguém encerrou. Sem prazo por inatividade: com a
 *  chamada estável o app não fala com o servidor, e a sala venceria no meio da conversa. */
export const ROOM_MAX_LIFE_MS = 24 * 60 * 60 * 1000;

/** Login do painel: tentativas erradas por endereço dentro da janela. */
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Sessão do operador no painel. */
export const OPERATOR_SESSION_MS = 12 * 60 * 60 * 1000;

// ——— Adaptação de qualidade (histerese; PROMPT.md emenda 3) ———

/** Amostragem de getStats(). */
export const STATS_INTERVAL_MS = 2000;

/** Degrada quando: perda > 8% OU RTT > 400 ms, em 3 amostras consecutivas. */
export const DEGRADE_LOSS = 0.08;
export const DEGRADE_RTT_MS = 400;
export const DEGRADE_SAMPLES = 3;

/** Recupera quando: perda < 2% E RTT < 350 ms, em 5 amostras consecutivas.
 *  (Era 250 ms: em campo, 04/09, 5G via relay vive entre 250 e 400 ms — caía na
 *  zona morta, zerava a sequência boa e nunca voltava a HD.) */
export const RECOVER_LOSS = 0.02;
export const RECOVER_RTT_MS = 350;
export const RECOVER_SAMPLES = 5;

/** Bitrate de áudio (Opus adapta sozinho; nós só limitamos o teto via setParameters). */
export const AUDIO_BITRATE_NORMAL = 64_000;
export const AUDIO_BITRATE_DEGRADED = 16_000;

/** Teto de bitrate do vídeo 720p. */
export const VIDEO_MAX_BITRATE = 1_200_000;

// ——— Escada de qualidade (extensão da emenda 3, conselho de 2026-09-04; Full HD em 25/12/2026) ———
// Cada lado adapta SÓ O QUE ENVIA (a métrica é o que o outro reporta receber).
// Ordem de sacrifício: resolução → vídeo → fidelidade da voz. A voz nunca cai.
//  -1 = Full HD:   1080p @ VIDEO_FHD_MAX_BITRATE + voz 64 kbps; só computador com câmera
//                  1080p, experimentado depois de HD estável (a chamada começa em HD)
//   0 = HD:        720p @ VIDEO_MAX_BITRATE + voz 64 kbps
//   1 = SD:        360p @ VIDEO_SD_MAX_BITRATE + voz 64 kbps
//   2 = só voz HD: vídeo desligado (foto/inicial no outro lado) + voz 64 kbps
//   3 = voz básica: vídeo desligado + voz 16 kbps
export type QualityTier = -1 | 0 | 1 | 2 | 3;
export const TIER_FHD: QualityTier = -1;
export const TIER_HD: QualityTier = 0;
export const TIER_SD: QualityTier = 1;
export const TIER_AUDIO_HD: QualityTier = 2;
export const TIER_AUDIO_LOW: QualityTier = 3;
export const TIER_MAX: QualityTier = 3;

/** Perfil Full HD. Medido em 25/12/2026 pelo relay, movimento na tela toda, num i7 de
 *  2013: VP8 29 fps com 16 ms por quadro; VP9 igual; AV1 27 fps com 30 ms. */
export const VIDEO_FHD_MAX_BITRATE = 3_000_000;
/** Em Full HD, sair menos que esta fração dos quadros da câmera = processador no limite. */
export const FHD_MIN_FPS_RATIO = 0.7;

/** "Limitado pela rede" também aparece quando quem limita é o nosso teto de 720p (o
 *  navegador não distingue). Com esta folga na estimativa, é o teto, e 1080p resolve. */
export const FHD_SPARE_BPS = 1_800_000;

/** A rede não segurou 1080p: espera antes de experimentar de novo. Dobra a cada queda
 *  seguida, até o teto, para a imagem não ficar subindo e descendo. A primeira espera é
 *  curta porque a estimativa de rede oscila no começo da chamada (medido: de 2,6 para
 *  1,0 Mbps e de volta em ~15 s, com rede de sobra). */
export const FHD_RETRY_MS = 30 * 1000;
export const FHD_RETRY_MAX_MS = 16 * 60 * 1000;

/** Perfil SD: 360p e teto de 400 kbps. */
export const VIDEO_SD_MAX_BITRATE = 400_000;

/** Descida: DEGRADE_* em DEGRADE_SAMPLES amostras desce UM degrau.
 *  Perda SEVERA (só perda — RTT alto em relay é normal) pula direto para o
 *  perfil "só voz HD": esperar em vídeo destruído é jogar bitrate fora.
 *  Subida: RECOVER_* em RECOVER_SAMPLES amostras sobe UM degrau, nunca pula. */
export const SEVERE_LOSS = 0.2;

/** Reconexão no meio da chamada: espera antes de tentar de novo. Dobra a cada
 *  tentativa sem sucesso, até o teto. */
export const RESTART_RETRY_MS = 15_000;
export const RESTART_RETRY_MAX_MS = 120_000;

/** Amostra com menos pacotes novos que isto é ignorada (não decidir sobre ruído). */
export const MIN_DELTA_PACKETS = 20;

/** Largura de banda estimada pelo navegador (availableOutgoingBitrate). Só conta
 *  quando o encoder declara que está limitado pela REDE (qualityLimitationReason
 *  = "bandwidth") — no início da chamada a estimativa nasce baixa e sobe; sem
 *  esse gate a escada desceria à toa nos primeiros segundos.
 *  Abaixo de BWE_ENTER_BELOW[degrau] o degrau atual é "ruim"; para SUBIR a partir
 *  de um degrau, a estimativa precisa passar de BWE_RECOVER_ABOVE[degrau]. */
export const BWE_ENTER_BELOW: Record<QualityTier, number> = {
  [-1]: FHD_SPARE_BPS,
  0: 600_000,
  1: 200_000,
  2: 50_000,
  3: 0,
};
export const BWE_RECOVER_ABOVE: Record<QualityTier, number> = {
  [-1]: Number.POSITIVE_INFINITY,
  // A estimativa não passa do que já se envia (medido: 1,2 Mbps em 720p, com rede de
  // sobra). Exigir mais seria nunca subir: 1080p é experimentado, e a escada volta.
  0: 1_000_000,
  1: 1_000_000,
  2: 450_000,
  3: 120_000,
};

/** Anti pisca-pisca adaptativo: subir e voltar a cair em menos de FLAP_WINDOW_MS
 *  dobra as amostras boas exigidas para a próxima subida (até FLAP_MAX_MULT×);
 *  FLAP_RESET_MS sem mudar de degrau zera o multiplicador. */
export const FLAP_WINDOW_MS = 60_000;
export const FLAP_MAX_MULT = 4;
export const FLAP_RESET_MS = 120_000;

// ——— Transferência via DataChannel (foto de fallback hoje; arquivos no futuro) ———

export const CHUNK_SIZE = 16 * 1024;
export const BUFFERED_AMOUNT_LOW = 64 * 1024;

/** Lado máximo da foto de perfil (redimensionada no cliente antes de enviar). */
export const AVATAR_MAX_SIDE = 256;

// ——— Apresentação de tela (track extra, propósito "screen") ———

/** Teto de bitrate da TELA por degrau da escada. A tela nunca perde resolução
 *  (texto a 360p é ilegível); perde bitrate e quadros por segundo. */
export const SCREEN_MAX_BITRATE: Record<QualityTier, number> = {
  [-1]: 2_500_000,
  0: 2_500_000,
  1: 1_000_000,
  2: 400_000,
  3: 150_000,
};
/** Captura da tela: 30 quadros por segundo (rolagem e mouse fluidos), até 1080p.
 *  Monitor maior que isso é reduzido: 4K custaria 4× o processamento e a internet. */
export const SCREEN_FRAME_RATE = 30;
export const SCREEN_MAX_WIDTH = 1920;
export const SCREEN_MAX_HEIGHT = 1080;
/** Codecs da tela, do melhor para o mais compatível. Medido em 25/12/2026 pelo relay
 *  (scripts/screen-bench.mjs), texto rolando em 1080p: AV1 29 fps com 0,9 Mbps;
 *  VP9 26 fps com 3,0 Mbps; VP8, o padrão do navegador, 29 fps com 3,2 Mbps. */
export const SCREEN_CODECS: readonly string[] = ["video/AV1", "video/VP9", "video/VP8"];
/** Teto da câmera de quem apresenta: ela aparece em miniatura e cede internet para a tela. */
export const CAMERA_WHILE_SCREEN_BITRATE = 300_000;

/** Teto do SOM da tela por degrau. Música e vídeo pedem mais que voz. */
export const SCREEN_AUDIO_MAX_BITRATE: Record<QualityTier, number> = {
  [-1]: 96_000,
  0: 96_000,
  1: 64_000,
  2: 32_000,
  3: 16_000,
};

// ——— Webchat (texto puro pelo DataChannel; efêmero, nunca persistido) ———

/** Teto de caracteres por mensagem — o que passar é cortado no envio e recusado no recebimento. */
export const CHAT_MAX_CHARS = 2000;
/** Mensagens mantidas em memória por chamada (as mais antigas saem). */
export const CHAT_MAX_MESSAGES = 500;

// ——— Arquivos no chat (DataChannel, purpose "file"; nunca persistido) ———

/** Teto por arquivo — conferido ANTES de transmitir e ANTES de aceitar pedaços. */
export const FILE_MAX_BYTES = 20 * 1024 * 1024;
/** Allowlist por EXTENSÃO do nome sanitizado (o mime declarado não vale nada).
 *  Fora daqui = recusado: tudo que um sistema executa ou um navegador roda. */
export const FILE_ALLOWED_EXT: readonly string[] = [
  // imagens de bitmap
  "png", "jpg", "jpeg", "gif", "webp", "heic",
  // documentos
  "pdf", "txt", "md", "csv", "docx", "xlsx", "pptx", "odt", "ods", "odp",
  // áudio e vídeo
  "mp3", "wav", "m4a", "ogg", "mp4", "webm", "mov",
  // compactados
  "zip", "7z", "rar",
];
/** Arquivos colados que esperam o envio ao mesmo tempo. */
export const FILE_TRAY_MAX = 10;
/** Nome de arquivo: tamanho máximo após sanitizar. */
export const FILE_NAME_MAX = 120;
