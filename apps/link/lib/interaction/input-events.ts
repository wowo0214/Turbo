function isComposingKey(event: KeyboardEvent) {
  // Safari 可能先结束 composition，再派发用于确认候选词的按键。
  return event.isComposing || event.keyCode === 229
}

export { isComposingKey }
