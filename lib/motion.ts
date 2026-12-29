import { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing } from "react-native";

export const ReducedMotionContext = createContext(true);

export function useReducedMotion() {
  return useContext(ReducedMotionContext);
}

// Animate the fill on the native thread without changing layout on every frame.
export function useProgressFill(ratio: number) {
  const reduced = useReducedMotion();
  const [fill] = useState(() => new Animated.Value(ratio));
  useLayoutEffect(() => {
    if (reduced) {
      fill.setValue(ratio);
      return;
    }
    const animation = Animated.timing(fill, {
      toValue: ratio,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [fill, ratio, reduced]);
  return { transformOrigin: "left center", transform: [{ scaleX: fill }] };
}

// The root owns a single listener. Avoid motion until the OS preference is known.
export function useMotionPreference() {
  const [reduced, setReduced] = useState(true);

  useEffect(() => {
    let current = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      changed = true;
      setReduced(enabled);
    });
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (current && !changed) setReduced(enabled);
    }).catch(() => {
      // Keep the reduced setting if the system preference is unavailable.
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);

  return reduced;
}
