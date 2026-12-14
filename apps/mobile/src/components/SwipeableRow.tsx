import React, { useEffect, useRef } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { AppIcon, type AppIconName } from "./AppIcons";

interface SecondarySwipeAction {
  label: string;
  icon: AppIconName;
  bgColor: string;
  textColor?: string;
  onPress: () => void;
}

interface SwipeableRowProps {
  rowId: string;
  isOpen: boolean;
  disabled?: boolean;
  actionWidth?: number;
  borderRadius?: number;
  marginBottom?: number;
  dangerColor?: string;
  secondaryAction?: SecondarySwipeAction;
  onOpenChange: (id: string | null) => void;
  onDelete: () => void;
  children: React.ReactNode;
}

/**
 * Native-feel horizontal left-swipe row with single-row mutex:
 * 1. Swipe left reveals optional secondary action ("更多") + crimson "删除" block.
 * 2. Background tray extends slightly under the foreground card's rounded corner to eliminate seam gaps.
 * 3. Background actions are hidden from TalkBack & pointer events while closed.
 */
export function SwipeableRow({
  rowId,
  isOpen,
  disabled = false,
  actionWidth = 76,
  borderRadius = 15,
  marginBottom = 9,
  dangerColor = "#DC2626",
  secondaryAction,
  onOpenChange,
  onDelete,
  children
}: SwipeableRowProps) {
  const totalWidth = secondaryAction ? actionWidth * 2 : actionWidth;
  const totalWidthRef = useRef(totalWidth);
  totalWidthRef.current = totalWidth;

  const translateX = useRef(new Animated.Value(0)).current;
  const openRef = useRef(isOpen);
  openRef.current = isOpen;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    Animated.spring(translateX, {
      toValue: isOpen && !disabled ? -totalWidth : 0,
      useNativeDriver: true,
      bounciness: 3,
      speed: 22
    }).start();
  }, [isOpen, disabled, totalWidth, translateX]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) => {
        if (disabledRef.current) return false;
        const isHorizontal = Math.abs(gs.dx) > 10 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.45;
        if (!isHorizontal) return false;
        return openRef.current || gs.dx < -8;
      },
      onPanResponderMove: (_, gs) => {
        const w = totalWidthRef.current;
        const base = openRef.current ? -w : 0;
        const next = Math.max(-w - 18, Math.min(0, base + gs.dx));
        translateX.setValue(next);
      },
      onPanResponderRelease: (_, gs) => {
        const w = totalWidthRef.current;
        const base = openRef.current ? -w : 0;
        const finalX = base + gs.dx;
        const shouldOpen = gs.vx < -0.35 || (finalX < -w * 0.38 && gs.vx < 0.25);
        if (shouldOpen) {
          onOpenChange(rowId);
          Animated.spring(translateX, {
            toValue: -w,
            useNativeDriver: true,
            bounciness: 3,
            speed: 22
          }).start();
        } else {
          if (openRef.current) onOpenChange(null);
          Animated.spring(translateX, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 3,
            speed: 22
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        const w = totalWidthRef.current;
        Animated.spring(translateX, {
          toValue: openRef.current ? -w : 0,
          useNativeDriver: true,
          bounciness: 3,
          speed: 22
        }).start();
      }
    })
  ).current;

  const seamUnderfillColor = secondaryAction ? secondaryAction.bgColor : dangerColor;

  return (
    <View style={[styles.wrapper, { borderRadius, marginBottom }]}>
      {/* Background revealed action tray (hidden from a11y & touches when closed) */}
      {!disabled && (
        <View
          pointerEvents={isOpen ? "auto" : "none"}
          importantForAccessibility={isOpen ? "yes" : "no-hide-descendants"}
          style={[
            styles.actionTray,
            {
              width: totalWidth + 20,
              backgroundColor: seamUnderfillColor,
              borderRadius
            }
          ]}
        >
          {secondaryAction && (
            <Pressable
              onPress={() => {
                onOpenChange(null);
                secondaryAction.onPress();
              }}
              accessibilityLabel={secondaryAction.label}
              style={[
                styles.actionBtn,
                {
                  width: actionWidth,
                  backgroundColor: secondaryAction.bgColor
                }
              ]}
            >
              <AppIcon
                name={secondaryAction.icon}
                size={18}
                color={secondaryAction.textColor ?? "#FFFFFF"}
              />
              <Text
                style={[
                  styles.actionText,
                  { color: secondaryAction.textColor ?? "#FFFFFF" }
                ]}
              >
                {secondaryAction.label}
              </Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              onOpenChange(null);
              onDelete();
            }}
            accessibilityLabel="删除"
            style={[
              styles.actionBtn,
              {
                width: actionWidth,
                backgroundColor: dangerColor,
                borderTopRightRadius: borderRadius,
                borderBottomRightRadius: borderRadius
              }
            ]}
          >
            <AppIcon name="trash" size={18} color="#FFFFFF" />
            <Text style={styles.actionText}>删除</Text>
          </Pressable>
        </View>
      )}

      {/* Foreground sliding card */}
      <Animated.View
        {...panResponder.panHandlers}
        style={{ transform: [{ translateX }] }}
      >
        {children}
        {isOpen && !disabled && (
          <Pressable
            onPress={() => onOpenChange(null)}
            style={StyleSheet.absoluteFill}
          />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "relative",
    overflow: "hidden"
  },
  actionTray: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "stretch",
    justifyContent: "flex-end"
  },
  actionBtn: {
    alignItems: "center",
    justifyContent: "center",
    gap: 4
  },
  actionText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "700"
  }
});
