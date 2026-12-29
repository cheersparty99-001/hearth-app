// Layout changes must not pull a reader away from an earlier part of the conversation.
type ScrollMetrics = {
  contentOffset: { y: number };
  contentSize: { height: number };
  layoutMeasurement: { height: number };
};

export function createChatScroll(
  scroll: (animated: boolean) => void,
  schedule = requestAnimationFrame,
  cancel = cancelAnimationFrame,
) {
  let following = true;
  let movement: "idle" | "drag" | "released" | "momentum" = "idle";
  let frame: number | undefined;
  let animateNext = false;

  function cancelPending() {
    if (frame !== undefined) cancel(frame);
    frame = undefined;
    animateNext = false;
  }

  function layoutChanged() {
    if (!following || movement === "drag" || movement === "momentum" || frame !== undefined) return;
    frame = schedule(() => {
      frame = undefined;
      const animated = animateNext;
      animateNext = false;
      if (!following || movement === "drag" || movement === "momentum") return;
      // A programmatic scroll can also emit momentum events.
      movement = "idle";
      scroll(animated);
    });
  }

  function beginDrag() {
    cancelPending();
    movement = "drag";
    following = false;
  }

  function onScroll({ nativeEvent }: { nativeEvent: ScrollMetrics }) {
    // Ignore events from our own scrolls and resizing the viewport for the keyboard.
    if (movement !== "idle" || !following) {
      const { contentSize, contentOffset, layoutMeasurement } = nativeEvent;
      following = contentSize.height - layoutMeasurement.height - contentOffset.y <= 32;
    }
  }

  function endDrag(event: { nativeEvent: ScrollMetrics }) {
    onScroll(event);
    movement = "released";
  }

  function beginMomentum() {
    if (movement !== "released") return;
    cancelPending();
    movement = "momentum";
  }

  function endMomentum(event: { nativeEvent: ScrollMetrics }) {
    if (movement !== "momentum") return;
    onScroll(event);
    movement = "idle";
  }

  function sent() {
    following = true;
    movement = "idle";
    animateNext = true;
  }

  return { layoutChanged, beginDrag, onScroll, endDrag, beginMomentum, endMomentum, sent, cancelPending };
}
