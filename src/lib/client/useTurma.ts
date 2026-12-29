"use client";

// Ligação do navegador com a turma. Tudo que sai daqui (voz, imagem, tela e mensagens)
// é cifrado com a chave do link antes de chegar ao servidor de mídia.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ConnectionState,
  DisconnectReason,
  ExternalE2EEKeyProvider,
  Room,
  RoomEvent,
  Track,
  VideoPreset,
  isE2EESupported,
  type LocalTrack,
  type LocalTrackPublication,
  type Participant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "livekit-client";
import { cameraConstraints, captureScreen } from "@/lib/client/media";
import {
  PHOTO_COUNTDOWN_MS,
  PHOTO_TOPIC,
  audible,
  guestsOf,
  isProfessor,
  photoDesk,
  selfPortrait,
  receiveProfiles,
  sendPortrait,
  sendProfile,
  stillFace,
  recordsSmoothly,
  startRecording,
  type PhotoDesk,
  type Recording,
} from "@/lib/client/turmaMedia";
import { MARK_TOPIC, MarkBoard } from "@/lib/client/markBoard";
import { receiveTurmaFiles, sendTurmaFile } from "@/lib/client/turmaFiles";
import { checkFile, newChatId, parseChatPayload, sanitizeChatText, type FileTransfer } from "@/lib/shared/chat";
import {
  TURMA_FILES_KEEP_BYTES,
  TURMA_SCREEN_SEND,
  TURMA_STUDENT,
  TURMA_TEACHER,
  TURMA_THUMB,
  callsAdmin,
  captionsAt,
  handAt,
  handTime,
  facePhoto,
  screenCapture,
  SCREEN_PACE,
  TURMA_SCREEN_SMALL,
  screenPace,
  screenSend,
  shelf,
  shownName,
  turmaSeal,
  withoutCall,
} from "@/lib/shared/turma";

export interface TurmaPerson {
  id: string;
  name: string;
  professor: boolean;
  me: boolean;
  camera: Track | null;
  screen: Track | null;
  /** Escolhida antes de entrar: aparece quando a câmera para. */
  photo: string | null;
  micOn: boolean;
  /** O servidor permite que ele abra o microfone. */
  micAllowed: boolean;
  speaking: boolean;
  /** Quando levantou a mão (0 = não levantou): a fila respeita a ordem. */
  handAt: number;
  /** Professor gravando a aula agora. */
  recording: boolean;
}

export interface TurmaMessage {
  id: string;
  /** Identidade de quem escreveu. */
  who: string;
  from: string;
  /** Pela identidade que o servidor deu, não pelo nome que a pessoa escolheu. */
  professor: boolean;
  mine: boolean;
  /** Em mensagem de arquivo, o nome dele. */
  text: string;
  at: number;
  /** Escrita por mim, convidado, sem marcar o admin: ele não recebe. */
  guestsOnly?: boolean;
  /** De convidado para o admin: um quadro da câmera dele na hora do envio (endereço `data:`). */
  photo?: string;
  file?: FileTransfer;
}

export interface TurmaOptions {
  url: string;
  token: string;
  professor: boolean;
  micsLocked: boolean;
  entryLocked: boolean;
  chatLocked: boolean;
  encryptionKey: string;
  stream: MediaStream;
  photo: Blob | null;
  /** Muda a cada volta depois de uma queda: abre outra ligação com a mesma tela e a mesma câmera. */
  visit: number;
  /** A ligação caiu de vez: quem chama pede outra entrada e muda `visit`. */
  onDrop: () => void;
  onEnd: (title: string, body: string) => void;
}

const CHAT_TOPIC = "chat";
/** Quem ainda não entrou tenta mais estas vezes; depois lê o motivo. Quem já entrou insiste sem limite. */
const ENTRY_RETRIES = 3;
const CHAT_KEEP = 300;
/** Com folga para o maior texto permitido e o selo; acima disso não é mensagem da página. */
const CHAT_MAX_BYTES = 32 * 1024;
const preset = (p: { width: number; height: number; bitrate: number; fps: number }) =>
  new VideoPreset(p.width, p.height, p.bitrate, p.fps);

function person(p: Participant, room: Room, photo: string | null): TurmaPerson {
  const mic = p.getTrackPublication(Track.Source.Microphone);
  const camera = p.getTrackPublication(Track.Source.Camera);
  const sources = p.permissions?.canPublishSources ?? [];
  return {
    id: p.identity,
    name: shownName(p.name ?? "", isProfessor(p)),
    professor: isProfessor(p),
    me: p === room.localParticipant,
    camera: camera && !camera.isMuted ? (camera.track ?? null) : null,
    screen: p.getTrackPublication(Track.Source.ScreenShare)?.track ?? null,
    photo,
    micOn: Boolean(mic && !mic.isMuted),
    // Lista vazia = sem restrição. 2 = microfone no protocolo do servidor.
    micAllowed: sources.length === 0 || sources.includes(2),
    speaking: p.isSpeaking,
    handAt: handOf(p),
    recording: isProfessor(p) && p.attributes["gravando"] === "1",
  };
}

/** Quando levantou a mão; 0 = abaixada. */
const handOf = (p: Participant) => handAt(p.attributes["mao"]);

/** O que a legenda diz: o texto sem a marca, ou o nome do arquivo. */
export const captionText = (m: TurmaMessage) => (m.file ? `📎 ${m.text}` : withoutCall(m.text) || m.text);

const trimmed = (list: TurmaMessage[]) => list.slice(-CHAT_KEEP);

export function useTurma(opts: TurmaOptions) {
  const { url, token, professor, encryptionKey, stream, photo, visit } = opts;
  const roomRef = useRef<Room | null>(null);
  /** Imagem e som da tela que apresento. Um esquecido, e o navegador segue avisando que ela está compartilhada. */
  const myScreenRef = useRef<MediaStreamTrack[]>([]);
  const releaseScreen = useCallback(() => {
    for (const t of myScreenRef.current) t.stop();
    myScreenRef.current = [];
  }, []);
  const [people, setPeople] = useState<TurmaPerson[]>([]);
  const [state, setState] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [micsLocked, setMicsLocked] = useState(opts.micsLocked);
  const [entryLocked, setEntryLocked] = useState(opts.entryLocked);
  /** Na referência também: quem recebe confere na chegada, sem esperar a tela. */
  const [chatLocked, setChatLocked] = useState(opts.chatLocked);
  const chatLockedRef = useRef(opts.chatLocked);
  /** Hora do clique da foto da turma (null = nenhuma). */
  const [photoAt, setPhotoAt] = useState<number | null>(null);
  /** Som da reunião neste aparelho. A gravação não passa por aqui: continua com as vozes. */
  const [speakerOn, setSpeakerOn] = useState(true);
  const speakerRef = useRef(true);
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const recordingRef = useRef<Recording | null>(null);
  /** Escolhendo o arquivo: um segundo clique não pode começar outra gravação. */
  const recordStarting = useRef(false);
  const deskRef = useRef<PhotoDesk | null>(null);
  /** Marcações na tela: as minhas sobrevivem a uma queda; as dos outros vêm de novo. */
  const [board] = useState(() => new MarkBoard());
  const sealRef = useRef("");
  const [messages, setMessages] = useState<TurmaMessage[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const patchFile = useCallback((id: string, change: Partial<FileTransfer>) => {
    setMessages((prev) => prev.map((m) => (m.id === id && m.file ? { ...m, file: { ...m.file, ...change } } : m)));
  }, []);
  /** Um envio por vez: o próximo espera o anterior. */
  const sending = useRef<Promise<void>>(Promise.resolve());
  const posting = useRef<Promise<void>>(Promise.resolve());
  /** Identidade → endereço da foto escolhida antes de entrar. */
  const profiles = useRef(new Map<string, string>());
  const [notice, setNotice] = useState<string | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const onEndRef = useRef(opts.onEnd);
  onEndRef.current = opts.onEnd;
  /** Microfone como estava antes da queda: quem estava calado volta calado. */
  const talking = useRef(professor);
  /** Mão levantada: quem volta de uma queda não perde o lugar na fila. */
  const hand = useRef("");
  const entered = useRef(false);
  /** A câmera usada por último: religar volta nela. */
  const lastCam = useRef<string | undefined>(undefined);
  /** Um clique de câmera ou microfone por vez. */
  const swapping = useRef(false);
  /** Saída de som escolhida ("" = a padrão do sistema). */
  const sinkRef = useRef("");
  const [speakerId, setSpeakerId] = useState("");
  /** O que a queda interrompeu e só a pessoa pode recomeçar. */
  const lost = useRef({ screen: false, recording: false });
  /** Arquivos recebidos. Fora da lista de mensagens: o teto vale mesmo para arquivo cuja mensagem já saiu dela. */
  const [received] = useState(() =>
    shelf<string>(TURMA_FILES_KEEP_BYTES, (id, link) => {
      URL.revokeObjectURL(link);
      patchFile(id, { status: "expired", url: undefined });
    }),
  );
  useEffect(() => () => received.clear(), [received]);

  useEffect(() => {
    const stopAll = () => {
      for (const t of stream.getTracks()) t.stop();
    };
    if (!isE2EESupported()) {
      stopAll();
      onEndRef.current(
        "Este navegador não serve para a reunião",
        "Ele não consegue proteger a reunião de ponta a ponta. Abra o link no Chrome, Edge, Firefox ou Safari atualizado.",
      );
      return;
    }
    let left = false;
    const returning = entered.current;
    const talk = talking.current;
    if (visit > 0) {
      // As travas podem ter mudado enquanto a internet estava fora.
      setMicsLocked(optsRef.current.micsLocked);
      setEntryLocked(optsRef.current.entryLocked);
      chatLockedRef.current = optsRef.current.chatLocked;
      setChatLocked(chatLockedRef.current);
      // Envio preso na ligação antiga não pode segurar os próximos.
      sending.current = Promise.resolve();
      posting.current = Promise.resolve();
    }
    const keyProvider = new ExternalE2EEKeyProvider();
    const worker = new Worker(new URL("livekit-client/e2ee-worker", import.meta.url));
    const room = new Room({
      // O servidor manda só o que está na tela, no tamanho em que aparece.
      adaptiveStream: true,
      // Camada que ninguém está vendo deixa de ser enviada.
      dynacast: true,
      stopLocalTrackOnUnpublish: false,
      ...(sinkRef.current ? { audioOutput: { deviceId: sinkRef.current } } : {}),
      encryption: { keyProvider, worker },
    });
    roomRef.current = room;

    // Muitos eventos por segundo com a turma cheia: uma atualização de tela a cada 150 ms basta.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      timer ??= setTimeout(() => {
        timer = null;
        if (left) return;
        if (room.state === ConnectionState.Connected) talking.current = room.localParticipant.isMicrophoneEnabled;
        setPeople([room.localParticipant, ...room.remoteParticipants.values()].map((p) => person(p, room, profiles.current.get(p.identity) ?? null)));
        // A biblioteca religa o som ao prender a voz de novo, depois de uma queda.
        applySpeaker(speakerRef.current);
      }, 150);
    };
    // Só toca microfone, ou som de tela de professor. O servidor de mídia (1.14.1) já recusa
    // voz com rótulo de câmera; esta é a segunda barreira, caso uma versão futura deixe passar.
    const sounds = new Map<RemoteTrack, HTMLMediaElement>();
    const audio = (track: RemoteTrack, pub: RemoteTrackPublication, from: Participant, on: boolean) => {
      if (track.kind !== Track.Kind.Audio) return;
      if (on && !audible(pub.source, from)) return pub.setSubscribed(false);
      if (on) {
        const el = document.body.appendChild(track.attach());
        el.setAttribute("data-turma-audio", "1");
        el.muted = !speakerRef.current;
        sounds.set(track, el);
      } else {
        // A biblioteca solta o som antes de avisar: `detach()` aqui já não diz qual era o elemento.
        sounds.get(track)?.remove();
        sounds.delete(track);
      }
    };
    // O professor pediu a foto: contagem na tela e, no fim dela, uma foto da própria câmera.
    let posing = false;
    const portrait = (to: string) => {
      if (posing) return;
      posing = true;
      const at = Date.now() + PHOTO_COUNTDOWN_MS;
      setPhotoAt(at);
      const camera = stream.getVideoTracks()[0];
      void (camera ? selfPortrait(camera, at) : Promise.resolve(null))
        .then((photo) => (photo && !left ? sendPortrait(room, sealRef.current, photo, to) : undefined))
        .catch(() => undefined)
        .finally(() => {
          posing = false;
          if (!left) setPhotoAt(null);
        });
    };
    if (professor) deskRef.current = photoDesk(room, () => sealRef.current);
    const isAdmin = (id: string) => {
      const who = room.remoteParticipants.get(id);
      return Boolean(who && isProfessor(who));
    };
    board.receivePictures(room, () => sealRef.current, isAdmin);
    const photos = profiles.current;
    const keepPhoto = (id: string, picture: Blob | null) => {
      const old = photos.get(id);
      if (old) URL.revokeObjectURL(old);
      if (picture) photos.set(id, URL.createObjectURL(picture));
      else photos.delete(id);
      refresh();
    };
    // A foto de quem entra chega uns 100 ms antes do aviso de que ele entrou: não exigir que já esteja na lista.
    receiveProfiles(room, () => sealRef.current, (id, picture) => {
      if (!left) keepPhoto(id, picture);
    });
    const showMe = (to?: string) => {
      if (photo && room.remoteParticipants.size > 0) void sendProfile(room, sealRef.current, photo, to).catch(() => undefined);
    };
    // Travado, mensagem e arquivo de convidado não entram na tela de ninguém, venham de onde vierem.
    const mayWrite = (who: Participant | undefined) => !chatLockedRef.current || Boolean(who && isProfessor(who));
    // O admin só recebe de convidado o que veio marcado com @admin.
    const forMe = (who: Participant | undefined, toAdmin: boolean) => !professor || toAdmin || Boolean(who && isProfessor(who));
    const accepts = (id: string, toAdmin: boolean) => {
      const who = room.remoteParticipants.get(id);
      return mayWrite(who) && forMe(who, toAdmin);
    };
    const chatArrived = (from: Participant, raw: { selo?: unknown; foto?: unknown } | null) => {
      if (raw?.selo !== sealRef.current || !mayWrite(from)) return;
      const msg = parseChatPayload(raw);
      if (!msg || !forMe(from, callsAdmin(msg.text))) return;
      const item = { id: `${from.identity}:${msg.id}`, who: from.identity, from: shownName(from.name ?? "", isProfessor(from)), professor: isProfessor(from), mine: false, text: msg.text, at: Date.now(), photo: facePhoto(raw.foto) ?? undefined };
      setMessages((prev) => trimmed([...prev, item]));
    };
    // Conversa só entre convidados (ver `sendMessage`).
    room.registerTextStreamHandler(CHAT_TOPIC, (reader, { identity }) => {
      void (async () => {
        let text = "";
        for await (const part of reader) if (text.length <= CHAT_MAX_BYTES) text += part;
        const from = room.remoteParticipants.get(identity);
        if (from && !left && text.length <= CHAT_MAX_BYTES) chatArrived(from, JSON.parse(text) as { selo?: unknown } | null);
      })().catch(() => undefined);
    });
    receiveTurmaFiles(room, () => sealRef.current, accepts, {
      start: ({ id, from, name, size, photo }) => {
        const who = room.remoteParticipants.get(from);
        const admin = Boolean(who && isProfessor(who));
        const item: TurmaMessage = {
          id,
          who: from,
          from: shownName(who?.name ?? "", admin),
          professor: admin,
          mine: false,
          text: name,
          at: Date.now(),
          photo,
          file: { size, bytes: 0, status: "receiving" },
        };
        setMessages((prev) => trimmed([...prev, item]));
      },
      progress: (id, bytes) => patchFile(id, { bytes }),
      end: (id, blob) => {
        if (!blob || left) return patchFile(id, { status: "failed" });
        const link = URL.createObjectURL(blob);
        received.put(id, blob.size, link);
        patchFile(id, { status: "done", bytes: blob.size, url: link });
      },
    });
    const applyLocks = (raw: string | undefined) => {
      try {
        const meta = JSON.parse(raw ?? "") as { micsLocked?: boolean; entryLocked?: boolean; chatLocked?: boolean };
        setMicsLocked(meta.micsLocked === true);
        setEntryLocked(meta.entryLocked === true);
        chatLockedRef.current = meta.chatLocked === true;
        setChatLocked(chatLockedRef.current);
      } catch {
        // Vazio: ninguém travou nada desde que a sala abriu; vale o que veio com a entrada.
      }
    };
    for (const e of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ParticipantAttributesChanged,
      RoomEvent.ParticipantNameChanged,
      RoomEvent.ParticipantPermissionsChanged,
    ] as const) {
      room.on(e, refresh);
    }
    for (const e of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected] as const) room.on(e, () => void tuneScreen(room));
    room
      // Quem chega depois recebe a foto quando já consegue ler dados: antes disso ela se perderia.
      .on(RoomEvent.ParticipantActive, (p) => {
        if (p === room.localParticipant) return;
        showMe(p.identity);
        if (professor) board.greet(p.identity);
      })
      // Quem recarrega a página sai e volta: a foto nova pode chegar antes do aviso da saída.
      .on(RoomEvent.ParticipantDisconnected, ({ identity }) => {
        board.forget(identity);
        setTimeout(() => !left && !room.remoteParticipants.has(identity) && keepPhoto(identity, null), 5000);
      })
      // Para os outros, uma queda longa é saída e volta: a foto precisa ir de novo.
      .on(RoomEvent.Reconnected, () => {
        showMe();
        if (professor) board.resend();
      })
      .on(RoomEvent.TrackSubscribed, (track, pub, from) => {
        audio(track, pub, from, true);
        refresh();
      })
      .on(RoomEvent.TrackUnsubscribed, (track, pub, from) => {
        audio(track, pub, from, false);
        refresh();
      })
      .on(RoomEvent.RoomMetadataChanged, applyLocks)
      // Ao entrar, a biblioteca recebe as travas e não avisa: podem ter mudado desde o pedido.
      .on(RoomEvent.SignalConnected, () => applyLocks(room.metadata))
      .on(RoomEvent.DataReceived, (bytes, from, _kind, topic) => {
        if (!from) return;
        try {
          const raw = JSON.parse(new TextDecoder().decode(bytes)) as { selo?: unknown; para?: unknown; zera?: unknown; passos?: unknown } | null;
          if (raw?.selo !== sealRef.current) return;
          if (topic === PHOTO_TOPIC && isProfessor(from)) return portrait(from.identity);
          if (topic === MARK_TOPIC && isProfessor(from)) return board.receive(from.identity, room.localParticipant.identity, raw);
          if (topic === CHAT_TOPIC) chatArrived(from, raw);
        } catch {
          // mensagem inválida: ignorada
        }
      })
      .on(RoomEvent.EncryptionError, () =>
        setNotice("Alguém entrou com um link incompleto: a imagem dessa pessoa não abre. Reenvie o link inteiro."),
      )
      .on(RoomEvent.ConnectionStateChanged, (s) =>
        setState(
          s === ConnectionState.Connected ? "connected" : s === ConnectionState.Connecting ? "connecting" : "reconnecting",
        ),
      )
      .on(RoomEvent.Disconnected, (reason) => {
        if (left) return;
        const presenting = myScreenRef.current.length > 0;
        releaseScreen();
        const final = [DisconnectReason.ROOM_DELETED, DisconnectReason.PARTICIPANT_REMOVED, DisconnectReason.DUPLICATE_IDENTITY];
        if (reason === undefined || !final.includes(reason)) {
          if (presenting) lost.current.screen = true;
          if (recordingRef.current) {
            lost.current.recording = true;
            void recordingRef.current.stop().catch(() => undefined);
            recordingRef.current = null;
            setRecordingSince(null);
          }
          setMessages((prev) =>
            prev.map((m) => (m.file?.status === "sending" || m.file?.status === "receiving" ? { ...m, file: { ...m.file, status: "failed" } } : m)),
          );
          return optsRef.current.onDrop();
        }
        stopAll();
        if (reason === DisconnectReason.ROOM_DELETED) {
          onEndRef.current("Reunião encerrada", "O link desta reunião deixou de funcionar. Até a próxima!");
        } else if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
          onEndRef.current("Você saiu da reunião", "O admin tirou você desta reunião.");
        } else {
          onEndRef.current("A reunião abriu em outra aba", "Você entrou de novo por este navegador. Continue na aba mais recente.");
        }
      });

    void (async () => {
      try {
        // Antes de conectar: nada chega sem já haver com o que comparar.
        sealRef.current = await turmaSeal(encryptionKey);
        await keyProvider.setKey(encryptionKey);
        await room.setE2EEEnabled(true);
        await room.connect(url, token);
        if (left) return;
        entered.current = true;
        if (photo) keepPhoto(room.localParticipant.identity, photo);
        showMe();
        if (professor) board.join(room, () => sealRef.current);
        refresh();
        const camera = stream.getVideoTracks()[0];
        // Quem desligou a câmera antes da queda volta com ela desligada.
        if (camera) await publishCamera(room, camera, professor);
        // O aluno entra calado; quem dá aula já entra falando.
        if (returning) {
          if (hand.current) await room.localParticipant.setAttributes({ mao: hand.current }).catch(() => undefined);
          // Um convidado pode ter perdido a permissão enquanto esteve fora: volta calado.
          if (talk) await publishMic(room, stream).catch(() => undefined);
          const { screen, recording } = lost.current;
          lost.current = { screen: false, recording: false };
          setNotice(
            `Você voltou à reunião.${screen ? " Apresente a tela de novo." : ""}${recording ? " A gravação parou na queda e o arquivo foi salvo: clique em Gravar para continuar em outro." : ""}`,
          );
        } else if (professor) await publishMic(room, stream);
      } catch {
        if (left) return;
        left = true;
        if (entered.current || visit < ENTRY_RETRIES) {
          void room.disconnect(false);
          return optsRef.current.onDrop();
        }
        stopAll();
        void room.disconnect();
        onEndRef.current(
          "Não conseguimos entrar na reunião",
          "O servidor não respondeu, ou a reunião está cheia. Abra o link de novo em alguns instantes.",
        );
      }
    })();

    return () => {
      left = true;
      // A gravação termina e o arquivo é fechado mesmo se a conexão caiu.
      void recordingRef.current?.stop();
      recordingRef.current = null;
      if (timer) clearTimeout(timer);
      board.leave(room);
      releaseScreen();
      void room.disconnect();
      worker.terminate();
      for (const el of document.querySelectorAll("[data-turma-audio]")) el.remove();
      for (const link of photos.values()) URL.revokeObjectURL(link);
      photos.clear();
    };
  }, [visit, url, token, professor, encryptionKey, stream, photo, patchFile, releaseScreen, received, board]);

  const toggleMic = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone) as LocalTrackPublication | undefined;
    try {
      if (!pub) await publishMic(room, stream);
      else if (pub.isMuted) await pub.unmute();
      else await pub.mute();
    } catch {
      setNotice("O admin desligou os microfones. Levante a mão para falar.");
    }
  }, [stream]);

  /** Encerrar de verdade apaga a luz da câmera; só esconder a imagem deixaria a luz acesa. */
  const releaseCamera = useCallback(() => {
    for (const t of stream.getVideoTracks()) {
      lastCam.current = t.getSettings().deviceId;
      stream.removeTrack(t);
      t.stop();
    }
  }, [stream]);

  /** Abre a câmera ou o microfone pedido e o põe no lugar do atual, sem interromper a reunião. */
  const swapDevice = useCallback(
    async (kind: "audio" | "video", deviceId?: string) => {
      const room = roomRef.current;
      if (!room || swapping.current) return;
      swapping.current = true;
      const pub = room.localParticipant.getTrackPublication(kind === "audio" ? Track.Source.Microphone : Track.Source.Camera) as LocalTrackPublication | undefined;
      try {
        const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) };
        // Celular não abre duas câmeras ao mesmo tempo: a atual sai antes.
        if (kind === "video") releaseCamera();
        const open = (id?: string) => navigator.mediaDevices.getUserMedia(kind === "audio" ? { audio } : { video: cameraConstraints(id) });
        const got = await open(deviceId).catch((e: unknown) => {
          // A câmera de antes pode ter sido desconectada: serve a que houver.
          if (kind === "audio" || !deviceId) throw e;
          return open();
        });
        const next = got.getTracks()[0]!;
        // Saiu ou caiu enquanto o navegador abria o aparelho.
        if (roomRef.current !== room || room.state === ConnectionState.Disconnected) return next.stop();
        if (kind === "audio") {
          // Quem está mudo troca de microfone mudo, sem um instante de som.
          next.enabled = Boolean(pub && !pub.isMuted);
          for (const old of stream.getAudioTracks()) {
            stream.removeTrack(old);
            old.stop();
          }
          stream.addTrack(next);
          return void (await pub?.track?.replaceTrack(next, true));
        }
        stream.addTrack(next);
        if (!pub?.track) return await publishCamera(room, next, professor);
        await fitCamera(next, professor);
        await pub.track.replaceTrack(next, true);
        await pub.unmute();
      } catch {
        if (kind === "video") await pub?.mute().catch(() => undefined);
        setNotice(kind === "audio" ? "Não conseguimos usar esse microfone." : "Não conseguimos abrir a câmera. Veja se outro programa está usando ou se o navegador tem permissão.");
      } finally {
        swapping.current = false;
      }
    },
    [professor, releaseCamera, stream],
  );

  const toggleCam = useCallback(async () => {
    const pub = roomRef.current?.localParticipant.getTrackPublication(Track.Source.Camera) as LocalTrackPublication | undefined;
    if (!pub || pub.isMuted) return swapDevice("video", lastCam.current);
    if (swapping.current) return;
    await pub.mute();
    releaseCamera();
  }, [releaseCamera, swapDevice]);

  const chooseSpeaker = useCallback(async (deviceId: string) => {
    try {
      await roomRef.current?.switchActiveDevice("audiooutput", deviceId);
      sinkRef.current = deviceId;
      setSpeakerId(deviceId);
    } catch {
      setNotice("Não conseguimos usar essa saída de som.");
    }
  }, []);

  const toggleSpeaker = useCallback(() => {
    speakerRef.current = !speakerRef.current;
    applySpeaker(speakerRef.current);
    setSpeakerOn(speakerRef.current);
  }, []);

  const toggleHand = useCallback(async () => {
    const me = roomRef.current?.localParticipant;
    if (!me) return;
    const others = [...(roomRef.current?.remoteParticipants.values() ?? [])].map(handOf);
    hand.current = handOf(me) ? "" : String(handTime(others, Date.now()));
    await me.setAttributes({ mao: hand.current }).catch(() => undefined);
  }, []);

  const stopScreen = useCallback(async () => {
    const me = roomRef.current?.localParticipant;
    for (const source of [Track.Source.ScreenShare, Track.Source.ScreenShareAudio]) {
      const track = me?.getTrackPublication(source)?.track;
      if (!me || !track) continue;
      await me.unpublishTrack(track.mediaStreamTrack);
    }
    releaseScreen();
  }, [releaseScreen]);

  const startScreen = useCallback(
    async (given?: MediaStream) => {
      const room = roomRef.current;
      if (!room) return;
      const me = room.localParticipant;
      const max = monitorSize();
      const captured = given ?? (await captureScreen(max).catch(() => null));
      const video = captured?.getVideoTracks()[0];
      if (!captured || !video) return;
      releaseScreen();
      myScreenRef.current = captured.getTracks();
      video.contentHint = "detail";
      video.addEventListener("ended", () => void stopScreen());
      const send = screenSend(room.remoteParticipants.size);
      hintScreenStart(room);
      await me.publishTrack(video, {
        source: Track.Source.ScreenShare,
        videoCodec: "vp9",
        backupCodec: false,
        simulcast: false,
        // Com 3 camadas e captura em 1440p, o convidado recebia menos quadros na rolagem contínua.
        scalabilityMode: "L1T2",
        degradationPreference: "maintain-resolution",
        // No começo a internet estimada é pouca, e a câmera, pequena na tela, levava metade.
        screenShareEncoding: { maxBitrate: Math.min(send.bitrate, SCREEN_START_BITRATE), maxFramerate: send.fps, priority: "high" },
      });
      // Sobe ao teto de verdade, e alguém pode ter entrado enquanto ela era publicada.
      void tuneScreen(room);
      paceScreen(room, video);
      const sound = captured.getAudioTracks()[0];
      if (sound) await me.publishTrack(sound, { source: Track.Source.ScreenShareAudio, dtx: false });
    },
    [stopScreen, releaseScreen],
  );

  const sendMessage = useCallback((raw: string): boolean => {
    const room = roomRef.current;
    const text = sanitizeChatText(raw);
    if (!room || !text) return false;
    if (!professor && !withoutCall(text)) {
      setNotice("Escreva a mensagem depois de @admin.");
      return false;
    }
    const msg = { id: newChatId(), text, at: Date.now() };
    const guestsOnly = !professor && !callsAdmin(text);
    const packet = (foto?: string | null) => JSON.stringify({ ...msg, selo: sealRef.current, ...(foto ? { foto } : {}) });
    const me = room.localParticipant;
    const to = guestsOf(room);
    const failed = () => setNotice("A mensagem não foi enviada. Tente de novo.");
    if (professor) {
      void me.publishData(new TextEncoder().encode(packet()), { reliable: true, topic: CHAT_TOPIC }).catch(failed);
    } else if (!guestsOnly) {
      // Fotografa já; a fila mantém a ordem das mensagens se uma foto demorar mais que a seguinte.
      const photo = stillFace(stream.getVideoTracks()[0]);
      posting.current = posting.current
        .then(async () => me.publishData(new TextEncoder().encode(packet(await photo)), { reliable: true, topic: CHAT_TOPIC }))
        .catch(failed);
    } else if (to.length > 0) {
      // Com a cifra ligada, `publishData` (2.26.3) esconde o destino do servidor, que entrega a todos.
      // O envio em partes leva o destino por fora. Lista vazia seria "todos": aí não há para quem mandar.
      void me.sendText(packet(), { topic: CHAT_TOPIC, destinationIdentities: to }).catch(failed);
    }
    setMessages((prev) => trimmed([...prev, { ...msg, who: room.localParticipant.identity, from: "Você", professor: false, mine: true, guestsOnly }]));
    return true;
  }, [professor, stream]);

  const sendFile = useCallback(
    (file: File, toAdmin: boolean): void => {
      const room = roomRef.current;
      const r = checkFile(file.name, file.size);
      if (!r.ok) return setNotice(`${file.name}: ${r.reason}`);
      if (!room) return;
      const id = newChatId();
      const guestsOnly = !professor && !toAdmin;
      const item: TurmaMessage = {
        id,
        who: room.localParticipant.identity,
        from: "Você",
        professor: false,
        mine: true,
        text: r.name,
        at: Date.now(),
        guestsOnly,
        file: { size: file.size, bytes: 0, status: "sending" },
      };
      setMessages((prev) => trimmed([...prev, item]));
      const photo = !professor && toAdmin ? stillFace(stream.getVideoTracks()[0]) : null;
      sending.current = sending.current.then(async () => {
        try {
          await sendTurmaFile(room, sealRef.current, file, r.name, { toAdmin, guestsOnly, photo: await photo }, (bytes) => patchFile(id, { bytes }));
          patchFile(id, { status: "done" });
        } catch {
          patchFile(id, { status: "failed" });
          setNotice(`${r.name} não foi enviado. Tente de novo.`);
        }
      });
    },
    [patchFile, professor, stream],
  );

  const stopRecording = useCallback(async () => {
    const rec = recordingRef.current;
    if (!rec) return;
    recordingRef.current = null;
    setRecordingSince(null);
    await rec.stop();
    // Se outra gravação começou enquanto esta fechava, o aviso continua na tela de todos.
    if (!recordingRef.current && !recordStarting.current) {
      await roomRef.current?.localParticipant.setAttributes({ gravando: "" }).catch(() => undefined);
    }
    setNotice("Gravação salva no seu computador.");
  }, []);

  const record = useCallback(async () => {
    const room = roomRef.current;
    if (!room || recordingRef.current || recordStarting.current) return;
    if (
      !recordsSmoothly() &&
      !window.confirm("Neste navegador a gravação sai com menos de 30 quadros por segundo. Para gravar em 1080p a 30, entre pelo Chrome ou pelo Edge. Gravar aqui mesmo assim?")
    ) {
      return;
    }
    recordStarting.current = true;
    // Só entra o que for escrito depois que os convidados foram avisados.
    let begun = Infinity;
    try {
      const rec = await startRecording(
        room,
        async () => {
          await room.localParticipant.setAttributes({ gravando: "1" });
          begun = Date.now();
        },
        () => {
          setNotice("A gravação parou: não foi possível escrever no arquivo. Confira o espaço em disco.");
          void recordingRef.current?.stop().catch(() => undefined);
          recordingRef.current = null;
          setRecordingSince(null);
          void room.localParticipant.setAttributes({ gravando: "" }).catch(() => undefined);
        },
        // Todas entram, com o chat do admin aberto ou não: ele não aparece no vídeo.
        () =>
          captionsAt(messagesRef.current.filter((m) => m.at >= begun), Date.now()).map(({ item: m }) => ({
            id: m.id,
            who: m.who,
            name: m.mine ? shownName(room.localParticipant.name ?? "", true) : m.from,
            admin: m.professor || m.mine,
            text: captionText(m),
            photo: m.photo ?? profiles.current.get(m.who),
          })),
        (identity) => profiles.current.get(identity),
        board,
        monitorSize().height,
      );
      if (!rec) return;
      recordingRef.current = rec;
      setRecordingSince(rec.since);
    } catch {
      void room.localParticipant.setAttributes({ gravando: "" }).catch(() => undefined);
      setNotice("Não foi possível gravar neste navegador. Use o Chrome ou o Edge no computador.");
    } finally {
      recordStarting.current = false;
    }
  }, [board]);

  // Fechar a aba no meio da gravação perderia o fim dela: o navegador pergunta antes.
  useEffect(() => {
    if (recordingSince === null) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [recordingSince]);

  const takePhoto = useCallback(async () => {
    const desk = deskRef.current;
    if (!desk) return;
    setPhotoAt(Date.now() + PHOTO_COUNTDOWN_MS);
    try {
      const { people: n, sharp } = await desk.take(stream.getVideoTracks()[0]);
      setNotice(`Foto salva: ${n} ${n === 1 ? "pessoa" : "pessoas"}${sharp < n ? `, ${sharp} em alta definição` : ", todas em alta definição"}.`);
    } catch {
      setNotice("A foto não saiu. Tente de novo.");
    }
    setPhotoAt(null);
  }, [stream]);

  // Gancho dos testes: tela de mentira e números reais do que chega.
  useEffect(() => {
    (window as unknown as Record<string, unknown>)["__turmaQA"] = { room: () => roomRef.current, startScreen, stopScreen };
  }, [startScreen, stopScreen]);

  return { board, people, state, entered: entered.current, micsLocked, entryLocked, chatLocked, photoAt, takePhoto, recordingSince, record, stopRecording, messages, notice, setNotice, toggleMic, toggleCam, swapDevice, chooseSpeaker, speakerId, toggleHand, speakerOn, toggleSpeaker, startScreen, stopScreen, sendMessage, sendFile };
}

const monitorSize = () => screenCapture({ screen: screen.width, ratio: devicePixelRatio, inner: innerWidth, outer: outerWidth });

const applySpeaker = (on: boolean) => {
  for (const el of document.querySelectorAll<HTMLMediaElement>("[data-turma-audio]")) el.muted = !on;
};

/** `scaleResolutionDownTo` reduz só o que sai para os convidados; o TypeScript ainda não o conhece. */
type ScreenLayer = RTCRtpEncodingParameters & { scaleResolutionDownTo?: { maxWidth: number; maxHeight: number } };

/**
 * A biblioteca diz ao navegador por qual velocidade começar: 90% do teto da tela. Começar pelo teto
 * de 8 Mbps encheu uma internet de 3 (medido em 27/12/2026: metade dos quadros e falhas na voz);
 * por 4, ela ficou igual e as boas não travaram mais em 1 a 2 Mbps.
 */
const SCREEN_START_BITRATE = 4_000_000;

/** Esse aviso sai uma vez só por ligação, e a câmera o gasta ao entrar (2.26.3): libera para a tela. */
function hintScreenStart(room: Room): void {
  const publisher = room.engine?.pcManager?.publisher as unknown as { hasAppliedVideoStartBitrate?: boolean } | undefined;
  if (publisher?.hasAppliedVideoStartBitrate) publisher.hasAppliedVideoStartBitrate = false;
}

/** Telas que estão saindo em 720p por falta de internet. */
const smallScreen = new WeakSet<MediaStreamTrack>();

/** Entrou ou saiu gente: a tela apresentada se ajusta à parte de cada um, sem recomeçar. */
async function tuneScreen(room: Room): Promise<void> {
  const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track as LocalTrack | undefined;
  const sender = track?.sender;
  // Duas vezes: a biblioteca também mexe nestes números, e uma mudança anula a outra.
  for (let i = 0; i < 2; i++) {
    const params = sender?.getParameters();
    const layer = params?.encodings[0] as ScreenLayer | undefined;
    if (!sender || !params || !layer) return;
    const { bitrate, fps } = screenSend(room.remoteParticipants.size);
    const size = track && smallScreen.has(track.mediaStreamTrack) ? TURMA_SCREEN_SMALL : TURMA_SCREEN_SEND;
    if (layer.maxBitrate === bitrate && layer.maxFramerate === fps && layer.scaleResolutionDownTo?.maxWidth === size.width) return;
    layer.maxBitrate = bitrate;
    layer.maxFramerate = fps;
    layer.scaleResolutionDownTo = { maxWidth: size.width, maxHeight: size.height };
    await sender.setParameters(params).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 1000));
  }
  // Navegador que não sabe reduzir só na saída: a captura inteira volta a 1080p.
  if ((sender?.getParameters().encodings[0] as ScreenLayer | undefined)?.scaleResolutionDownTo) return;
  await track?.mediaStreamTrack
    .applyConstraints({ width: { max: TURMA_SCREEN_SEND.width }, height: { max: TURMA_SCREEN_SEND.height } })
    .catch(() => undefined);
}

/** Acompanha a tela enviada e troca entre 1080p e 720p (`screenPace`). Para sozinho quando ela sai do ar. */
function paceScreen(room: Room, video: MediaStreamTrack): void {
  let pace = SCREEN_PACE;
  let last: { at: number; shown: number; sent: number; qp: number } | null = null;
  const timer = setInterval(async () => {
    const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track as LocalTrack | undefined;
    if (video.readyState === "ended" || track?.mediaStreamTrack !== video) return clearInterval(timer);
    const stats = [...((await track.sender?.getStats().catch(() => undefined))?.values() ?? [])];
    const out = stats.find((s) => s.type === "outbound-rtp");
    const source = stats.find((s) => s.type === "media-source");
    if (!out || !source) return;
    const now = { at: out.timestamp, shown: source.frames ?? 0, sent: out.framesEncoded ?? 0, qp: out.qpSum ?? 0 };
    const before = last;
    last = now;
    // Ninguém assistindo, ou a camada acabou de ser religada: não há o que medir.
    if (!before || out.active === false || now.at <= before.at || now.sent < before.sent) return;
    const s = (now.at - before.at) / 1000;
    const sent = now.sent - before.sent;
    const next = screenPace(pace, {
      shown: (now.shown - before.shown) / s,
      sent: sent / s,
      qp: sent > 0 ? (now.qp - before.qp) / sent : 255,
      fps: screenSend(room.remoteParticipants.size).fps,
    });
    const changed = next.small !== pace.small;
    pace = next;
    if (!changed) return;
    if (pace.small) smallScreen.add(video);
    else smallScreen.delete(video);
    void tuneScreen(room);
  }, 1000);
}

const fitCamera = (camera: MediaStreamTrack, professor: boolean) => {
  const size = professor ? TURMA_TEACHER : TURMA_STUDENT;
  return camera
    .applyConstraints({ width: { ideal: size.width }, height: { ideal: size.height }, frameRate: { ideal: size.fps } })
    .catch(() => undefined);
};

async function publishCamera(room: Room, camera: MediaStreamTrack, professor: boolean): Promise<void> {
  await fitCamera(camera, professor);
  await room.localParticipant.publishTrack(camera, {
    source: Track.Source.Camera,
    videoCodec: "vp8",
    simulcast: true,
    videoEncoding: preset(professor ? TURMA_TEACHER : TURMA_STUDENT).encoding,
    videoSimulcastLayers: professor ? [preset(TURMA_THUMB), preset(TURMA_STUDENT)] : [preset(TURMA_THUMB)],
  });
}

async function publishMic(room: Room, stream: MediaStream): Promise<void> {
  const mic = stream.getAudioTracks()[0];
  if (!mic) return;
  mic.enabled = true;
  await room.localParticipant.publishTrack(mic, { source: Track.Source.Microphone, dtx: true });
}
