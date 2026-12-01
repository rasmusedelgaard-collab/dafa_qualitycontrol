/**
 * Round 5: the app must not zoom on a phone. The viewport meta says `user-scalable=no` and the page
 * has `touch-action: pan-x pan-y` (no double-tap zoom), but iOS Safari still lets a pinch zoom the
 * page. This cancels Safari's pinch gestures and any two-finger move. Drawing surfaces (signature,
 * photo annotation) use pointer events, which a cancelled touch move does not stop.
 */
export function preventPinchZoom(doc: Document = document): () => void {
  const cancel = (e: Event) => {
    if (e.cancelable) e.preventDefault();
  };
  const multiTouch = (e: TouchEvent) => {
    if (e.touches.length > 1 && e.cancelable) e.preventDefault();
  };
  const options: AddEventListenerOptions = { passive: false };
  // Safari only: gesturestart/gesturechange are its pinch and rotate events.
  doc.addEventListener('gesturestart', cancel, options);
  doc.addEventListener('gesturechange', cancel, options);
  doc.addEventListener('touchmove', multiTouch, options);
  return () => {
    doc.removeEventListener('gesturestart', cancel, options);
    doc.removeEventListener('gesturechange', cancel, options);
    doc.removeEventListener('touchmove', multiTouch, options);
  };
}
