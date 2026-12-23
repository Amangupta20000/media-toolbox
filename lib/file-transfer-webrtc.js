export const FILE_TRANSFER_CHUNK_SIZE = 64 * 1024;
export const FILE_TRANSFER_BUFFER_HIGH_WATER = 4 * 1024 * 1024;
export const FILE_TRANSFER_BUFFER_LOW_WATER = 1 * 1024 * 1024;
export const FILE_TRANSFER_ICE_TIMEOUT_MS = 18_000;
export const FILE_TRANSFER_CONNECT_TIMEOUT_MS = 60_000;

const PUBLIC_STUN_SERVERS = Object.freeze([
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
]);

export function rtcConfigurationForMode() {
  // STUN is useful even on the same Wi-Fi network because mobile browsers
  // may expose only mDNS host candidates. It discovers candidates but never
  // relays file data; TURN remains intentionally excluded.
  return { iceServers: PUBLIC_STUN_SERVERS };
}
export function createTransferPeerConnection(mode) {
  if (typeof globalThis.RTCPeerConnection !== "function") throw new Error("This browser does not support direct browser transfers.");
  return new RTCPeerConnection(rtcConfigurationForMode(mode));
}

export function waitForIceGatheringComplete(peerConnection, timeout = FILE_TRANSFER_ICE_TIMEOUT_MS) {
  if (peerConnection.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      globalThis.clearTimeout(timer);
      peerConnection.removeEventListener?.("icegatheringstatechange", handleState);
      peerConnection.removeEventListener?.("icecandidate", handleCandidate);
      resolve();
    };
    const timer = globalThis.setTimeout(finish, timeout);
    const handleState = () => {
      if (peerConnection.iceGatheringState === "complete") finish();
    };
    const handleCandidate = (event) => {
      if (!event.candidate) finish();
    };
    peerConnection.addEventListener?.("icegatheringstatechange", handleState);
    peerConnection.addEventListener?.("icecandidate", handleCandidate);
  });
}

function waitForChannelOpen(channel, timeout = FILE_TRANSFER_CONNECT_TIMEOUT_MS) {
  if (channel.readyState === "open") return Promise.resolve(channel);
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = globalThis.setTimeout(() => finish(new Error("The direct connection timed out.")), timeout);
    const cleanup = () => {
      globalThis.clearTimeout(timer);
      channel.removeEventListener?.("open", handleOpen);
      channel.removeEventListener?.("close", handleClose);
      channel.removeEventListener?.("error", handleError);
    };
    const finish = (error) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (error) reject(error); else resolve(channel);
    };
    const handleOpen = () => finish();
    const handleClose = () => finish(new Error("The direct connection closed before it was ready."));
    const handleError = () => finish(new Error("The direct connection could not be opened."));
    channel.addEventListener?.("open", handleOpen);
    channel.addEventListener?.("close", handleClose);
    channel.addEventListener?.("error", handleError);
  });
}

export async function createOfferConnection({ mode, sessionId, nonce, file }) {
  const peerConnection = createTransferPeerConnection(mode);
  const controlChannel = peerConnection.createDataChannel("control", { ordered: true });
  const fileChannel = peerConnection.createDataChannel("file", { ordered: true });
  controlChannel.binaryType = "arraybuffer";
  fileChannel.binaryType = "arraybuffer";
  const offer = await peerConnection.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
  await peerConnection.setLocalDescription(offer);
  await waitForIceGatheringComplete(peerConnection);
  return { peerConnection, controlChannel, fileChannel, sdp: peerConnection.localDescription?.sdp || offer.sdp || "", mode, sessionId, nonce, file };
}

export async function createAnswerConnection({ mode, offerSdp, sessionId, nonce }) {
  const peerConnection = createTransferPeerConnection(mode);
  let channelTimer = null;
  let channelReject = null;
  const channelsPromise = new Promise((resolve, reject) => {
    const channels = {};
    channelReject = reject;
    peerConnection.addEventListener("datachannel", (event) => {
      if (event.channel.label === "control") channels.controlChannel = event.channel;
      if (event.channel.label === "file") channels.fileChannel = event.channel;
      event.channel.binaryType = "arraybuffer";
      if (channels.controlChannel && channels.fileChannel) {
        if (channelTimer) globalThis.clearTimeout(channelTimer);
        resolve(channels);
      }
    });
  });
  peerConnection.addEventListener("connectionstatechange", () => {
    const failed = ["failed", "closed"].includes(peerConnection.connectionState)
      || ["failed", "closed"].includes(peerConnection.iceConnectionState);
    if (failed) channelReject?.(new Error("The direct connection failed before the transfer channels opened."));
  });
  await peerConnection.setRemoteDescription({ type: "offer", sdp: offerSdp });
  const answer = await peerConnection.createAnswer();
  await peerConnection.setLocalDescription(answer);
  await waitForIceGatheringComplete(peerConnection);
  // Start the channel timeout only after the receiver has finished preparing
  // and gathering its answer. The sender still needs time to poll for that
  // answer, apply it, and complete the direct ICE/data-channel handshake.
  channelTimer = globalThis.setTimeout(() => channelReject?.(new Error("The direct connection did not open the transfer channels in time.")), FILE_TRANSFER_CONNECT_TIMEOUT_MS);
  return { peerConnection, channelsPromise, sdp: peerConnection.localDescription?.sdp || answer.sdp || "", mode, sessionId, nonce };
}

export async function applyAnswer(peerConnection, answerSdp) {
  await peerConnection.setRemoteDescription({ type: "answer", sdp: answerSdp });
  return peerConnection;
}

export async function waitForOfferChannels(controlChannel, fileChannel) {
  await Promise.all([waitForChannelOpen(controlChannel), waitForChannelOpen(fileChannel)]);
  return { controlChannel, fileChannel };
}

export function channelMessage(channel, handler) {
  const listener = (event) => handler(event.data, event);
  channel.addEventListener("message", listener);
  return () => channel.removeEventListener("message", listener);
}

export function sendControl(channel, message) {
  if (!channel || channel.readyState !== "open") return false;
  channel.send(JSON.stringify(message));
  return true;
}

export function parseControlMessage(data) {
  if (typeof data !== "string") return null;
  try {
    const parsed = JSON.parse(data);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function waitForBufferDrain(channel, highWater = FILE_TRANSFER_BUFFER_HIGH_WATER, lowWater = FILE_TRANSFER_BUFFER_LOW_WATER) {
  if (channel.bufferedAmount <= highWater) return Promise.resolve();
  channel.bufferedAmountLowThreshold = lowWater;
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = globalThis.setTimeout(() => finish(new Error("The transfer channel stopped responding.")), FILE_TRANSFER_CONNECT_TIMEOUT_MS);
    const cleanup = () => {
      globalThis.clearTimeout(timer);
      channel.removeEventListener?.("bufferedamountlow", handleLow);
      channel.removeEventListener?.("close", handleClose);
      channel.removeEventListener?.("error", handleError);
    };
    const finish = (error) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (error) reject(error); else resolve();
    };
    const handleLow = () => finish();
    const handleClose = () => finish(new Error("The transfer channel closed."));
    const handleError = () => finish(new Error("The transfer channel reported an error."));
    channel.addEventListener?.("bufferedamountlow", handleLow);
    channel.addEventListener?.("close", handleClose);
    channel.addEventListener?.("error", handleError);
  });
}

export async function sendFileChunks({ file, fileChannel, signal, chunkSize = FILE_TRANSFER_CHUNK_SIZE, onProgress, onChunk }) {
  const maxMessageSize = Number(fileChannel?.maxMessageSize || fileChannel?.transport?.maxMessageSize || 0);
  const safeChunkSize = maxMessageSize > 0 ? Math.min(chunkSize, Math.max(16 * 1024, maxMessageSize - 32)) : chunkSize;
  let offset = 0;
  while (offset < file.size) {
    if (signal?.aborted) throw new DOMException("The transfer was cancelled.", "AbortError");
    await waitForBufferDrain(fileChannel);
    const chunk = await file.slice(offset, Math.min(file.size, offset + safeChunkSize)).arrayBuffer();
    if (!chunk.byteLength) break;
    fileChannel.send(chunk);
    offset += chunk.byteLength;
    onChunk?.(new Uint8Array(chunk), offset);
    onProgress?.(offset, file.size);
  }
  return offset;
}

export function closeTransferConnection(peerConnection, ...channels) {
  for (const channel of channels) {
    try { channel?.close?.(); } catch { /* already closed */ }
  }
  try { peerConnection?.close?.(); } catch { /* already closed */ }
}
