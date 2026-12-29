/** 短い音（ピッ）と長い音（ポーン）。時報でよく使われる 440Hz と 880Hz */
export const TONES = {
  pip: { frequency: 440, length: 0.12, volume: 0.25 },
  long: { frequency: 880, length: 1.2, volume: 0.25 },
} as const;
