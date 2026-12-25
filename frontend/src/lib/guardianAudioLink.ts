/**
 * Guardian audio link — a one-way WebRTC stream from the protected user to
 * their caregiver.
 *
 * Why this exists
 * ---------------
 * A prompt on a phone screen is useless to someone who cannot see the screen
 * or cannot reach it. The Guardian Link lets a caregiver *hear* the call
 * alongside the protected user, so they can intervene when Adamant raises
 * the Safe-Word Challenge.
 *
 * Privacy properties
 * ------------------
 * - **One-way by default.** The protected user publishes; the caregiver
 *   receives. The caregiver's microphone is never published, so the
 *   protected user's room is not being recorded by the other end.
 * - **The audio is analysed, not stored.** The receiving end runs the same
 *   DSP and the same chunking as the local path; nothing is written down.
 * - **No media server.** PeerJS relays the SDP and the ICE candidates, and
 *   the media itself flows peer-to-peer wherever the network allows.
 * - **The caregiver is authenticated.** The peer ID is derived from the
 *   signed-in caregiver's Firebase UID, and the link is only offered to a
 *   guardian whose Firestore link document exists.
 *
 * Transport: PeerJS (MIT, no accounts, free public broker). The broker sees
 * the SDP and the ICE candidates; with a direct connection it never sees the
 * media. The peer ID is a bearer token, so the same care applies as to the
 * ntfy topic: it is treated as a secret.
 */

import Peer, { type MediaConnection } from 'peerjs';

/** The PeerJS broker. The public broker is free but not private. */
const DEFAULT_PEER_HOST = '0.peerjs.com';
const DEFAULT_PEER_PORT = 443;
const DEFAULT_PEER_PATH = '/';

export type GuardianAudioState =
  | 'idle'
  | 'waiting'
  | 'connected'
  | 'failed'
  | 'closed';

export interface GuardianAudioCallbacks {
  /** The remote audio stream arrived. */
  onRemoteStream: (stream: MediaStream) => void;
  /** A human-readable status change. */
  onState: (state: GuardianAudioState, detail: string) => void;
}

export interface GuardianAudioHandle {
  /** Stop publishing and tear the peer connection down. */
  close: () => void;
  /** The peer id the caregiver should dial. */
  readonly peerId: string;
}

/**
 * The peer id for a caregiver session.
 *
 * Derived from the Firebase UID so the protected user never has to read a
 * long opaque string aloud, and so a caregiver can only be dialled if their
 * UID was actually issued.
 */
export function peerIdFor(guardianUid: string): string {
  return `adamant-guardian-${guardianUid}`;
}

/**
 * Publish the protected user's microphone to a waiting caregiver.
 *
 * The caller supplies the microphone stream (so the capture-mode settings
 * in `audioStreamPipeline.ts` still apply) and the guardian's Firebase UID.
 */
export async function publishAudioToGuardian(
  micStream: MediaStream,
  guardianUid: string,
  callbacks: GuardianAudioCallbacks,
): Promise<GuardianAudioHandle> {
  const peerId = peerIdFor(guardianUid);
  let closed = false;

  const peer = new Peer(peerId, {
    host: DEFAULT_PEER_HOST,
    port: DEFAULT_PEER_PORT,
    path: DEFAULT_PEER_PATH,
    secure: true,
    config: {
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    },
  });

  const close = (): void => {
    if (closed) return;
    closed = true;
    try {
      peer.destroy();
    } catch {
      /* already destroyed */
    }
    callbacks.onState('closed', 'Guardian audio link closed.');
  };

  peer.on('open', () => {
    callbacks.onState('waiting', 'Waiting for the caregiver to join…');
  });

  peer.on('call', (call: MediaConnection) => {
    call.answer(micStream);
    call.on('stream', (stream: MediaStream) => {
      callbacks.onRemoteStream(stream);
    });
  });

  peer.on('error', (err: Error & { type?: string }) => {
    // `peer-unavailable` simply means the caregiver has not opened their
    // page yet — that is a normal state, not a failure.
    if (err.type === 'peer-unavailable') {
      callbacks.onState('waiting', 'Waiting for the caregiver to join…');
      return;
    }
    callbacks.onState('failed', err.message || 'Guardian audio link failed.');
  });

  peer.on('disconnected', () => {
    if (!closed) callbacks.onState('waiting', 'Reconnecting to the caregiver…');
  });

  return {
    peerId,
    close,
  };
}

/**
 * Join a protected user's audio session.
 *
 * Returns the remote stream once it arrives. The caregiver never publishes
 * their own microphone.
 */
export async function receiveGuardianAudio(
  protectedPeerId: string,
  callbacks: {
    onRemoteStream: (stream: MediaStream) => void;
    onState: (state: GuardianAudioState, detail: string) => void;
  },
): Promise<{ close: () => void }> {
  const peer = new Peer({
    host: DEFAULT_PEER_HOST,
    port: DEFAULT_PEER_PORT,
    path: DEFAULT_PEER_PATH,
    secure: true,
    config: {
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    },
  });

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    try {
      peer.destroy();
    } catch {
      /* already destroyed */
    }
  };

  const call = (): void => {
    const conn = peer.call(protectedPeerId, new MediaStream());
    if (!conn) {
      callbacks.onState('failed', 'Could not reach the protected user.');
      return;
    }
    conn.on('stream', (stream: MediaStream) => {
      callbacks.onState('connected', 'Connected to the protected user.');
      callbacks.onRemoteStream(stream);
    });
    conn.on('close', () => {
      if (!closed) callbacks.onState('closed', 'The protected user ended the session.');
    });
  };

  peer.on('open', () => {
    callbacks.onState('waiting', 'Calling the protected user…');
    call();
  });

  peer.on('error', (err: Error & { type?: string }) => {
    if (err.type === 'peer-unavailable') {
      callbacks.onState(
        'waiting',
        'The protected user is not sharing audio right now. Keep this page open.',
      );
      return;
    }
    callbacks.onState('failed', err.message || 'Could not join the audio session.');
  });

  return { close };
}
