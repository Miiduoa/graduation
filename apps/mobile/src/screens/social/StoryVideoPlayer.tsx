import React from 'react';
import type { VideoProps } from 'expo-av';
import { legacyVideoPlayer } from '../../utils/legacyVideoPlayer';

// Older app installations can still open text and photo stories without this native module.
export const supportsStoryVideo = legacyVideoPlayer !== null;

export function StoryVideoPlayer(props: VideoProps) {
  if (!legacyVideoPlayer) return null;
  const { Video, resizeMode } = legacyVideoPlayer;
  return <Video resizeMode={resizeMode} {...props} />;
}
