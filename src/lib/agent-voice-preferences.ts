export const defaultVoiceShortcut = 'Shift+Space';
export function voicePreferenceKey(userId?: number) { return `prysm-agent-voice:${userId || 0}`; }
export function readVoiceShortcut(userId?: number) {
  try { return localStorage.getItem(voicePreferenceKey(userId)) ?? defaultVoiceShortcut; } catch { return defaultVoiceShortcut; }
}
export function shortcutFromEvent(event: Pick<KeyboardEvent, 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>) {
  return [event.ctrlKey && 'Control', event.altKey && 'Alt', event.metaKey && 'Meta', event.shiftKey && 'Shift', event.code].filter(Boolean).join('+');
}
export function validVoiceShortcut(value: string) {
  if (value === '') return true;
  return /^(?:(?:Control|Alt|Meta|Shift)\+)+(?:Space|Key[A-Z]|Digit[0-9])$/.test(value) && !['Control+KeyS', 'Meta+KeyS', 'Control+KeyB', 'Meta+KeyB', 'Meta+Space', 'Control+Space'].includes(value);
}

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'color', 'range']);

/** True when the key goes into something the user is typing in. */
export function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(target.type);
}

/**
 * A Shift-only shortcut (the default, Shift+Space) is ordinary typing inside a
 * field: it must reach the field. A Shift key stuck by a remote-desktop session
 * would otherwise turn every space into a voice recording and block typing.
 */
export function shortcutBelongsToTyping(event: Pick<KeyboardEvent, 'target' | 'ctrlKey' | 'altKey' | 'metaKey'>) {
  return isTypingTarget(event.target) && !event.ctrlKey && !event.altKey && !event.metaKey;
}
