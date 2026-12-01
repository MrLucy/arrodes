export type TranscriptSegment = {
  startMs: number;
  endMs: number;
  text: string;
  speakerId?: number;
};

export type Recording = {
  id: number;
  name: string | null;
  groupId: number | null;
  path: string;
  createdAt: string;
  durationMs: number;
  status: "queued" | "transcribing" | "awaiting_config" | "ready" | "failed";
  error: string | null;
  segments: TranscriptSegment[];
  speakerNames: Record<number, string>;
  usesSpeakerTranscription: boolean;
};

export type RecordingGroup = {
  id: number;
  name: string;
};

export type RecordingLibrary = {
  recordings: Recording[];
  groups: RecordingGroup[];
  ungroupedName: string;
};

export function recordingName(recording: Recording) {
  return recording.name ?? `录音 ${recording.id}`;
}

export function formatDuration(milliseconds: number) {
  const total = Math.floor(milliseconds / 1_000);
  const hours = Math.floor(total / 3_600);
  const minutes = String(Math.floor((total % 3_600) / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

export function recordingSpeakerName(recording: Recording, speakerId: number) {
  return recording.speakerNames?.[speakerId] ?? `说话人 ${speakerId + 1}`;
}
