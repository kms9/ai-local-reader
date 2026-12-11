import React, { useEffect, useRef } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { AppIcon } from "./AppIcons";

interface SwipeableRowProps {
  rowId: string;
  isOpen: boolean;
  disabled?: boolean;
  actionWidth?: number;
  borderRadius?: number;
  marginBottom?: number;
  dangerColor?: string;
  onOpenChange: (id: string | null) => void;
  onDelete: () => void;
  children: React.ReactNode;
}

/**
 * Native-feel horizontal left-swipe row with single-row mutex:
 * 1. Swipe left reveals crimson "删除" action block.
 * 2. Tap once on "删除" executes delete directly without blocking Alert.
 * 3. Tapping row body while open smoothly closes it; vertical scrolling is preserved.
 */
export function SwipeableRow({
  rowId,
  isOpen,
  disabled = false,
  actionWidth = 80,
  borderRadius = 15,
  marginBottom = 9,
  dangerColor = "#DC2626",
  onOpenChange,
  onDelete,
  children
}: SwipeableRowProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const openRef = useRef(isOpen);
  openRef.current = isOpen;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    Animated.spring(translateX, {
      toValue: isOpen && !disabled ? -actionWidth : 0,
      useNativeDriver: true,
      bounciness: 3,
      speed: 22
    }).start();
  }, [isOpen, disabled, actionWidth, translateX]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) => {
        if (disabledRef.current) return false;
        // Only capture clearly horizontal swipes so FlatList vertical scroll stays buttery
        const isHorizontal = Math.abs(gs.dx) > 10 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.45;
        if (!isHorizontal) return false;
        // Allow left swipe when closed, or right/left swipe when already open
        return openRef.current || gs.dx < -8;
      },
      onPanResponderMove: (_, gs) => {
        const base = openRef.current ? -actionWidth : 0;
        const next = Math.max(-actionWidth - 18, Math.min(0, base + gs.dx));
        translateX.setValue(next);
      },
      onPanResponderRelease: (_, gs) => {
        const base = openRef.current ? -actionWidth : 0;
        const finalX = base + gs.dx;
        const shouldOpen = gs.vx < -0.35 || (finalX < -actionWidth * 0.42 && gs.vx < 0.25);
        if (shouldOpen) {
          onOpenChange(rowId);
          Animated.spring(translateX, {
            toValue: -actionWidth,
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
        Animated.spring(translateX, {
          toValue: openRef.current ? -actionWidth : 0,
          useNativeDriver: true,
          bounciness: 3,
          speed: 22
        }).start();
      }
    })
  ).current;

  return (
    <View style={[styles.wrapper, { borderRadius, marginBottom }]}>
      {/* Background revealed crimson delete button */}
      {!disabled && (
        <View style={[styles.actionTray, { width: actionWidth + 14, borderRadius }]}>
          <Pressable
            onPress={() => {
              onOpenChange(null);
              onDelete();
            }}
            style={[
              styles.deleteBtn,
              {
                width: actionWidth,
                backgroundColor: dangerColor,
                borderTopRightRadius: borderRadius,
                borderBottomRightRadius: borderRadius
              }
            ]}
          >
            <AppIcon name="trash" size={18} color="#FFFFFF" />
            <Text style={styles.deleteText}>删除</Text>
          </Pressable>
        </View>
      )}

      {/* Foreground sliding card */}
      <Animated.View
        {...panResponder.panHandlers}
        style={{ transform: [{ translateX }] }}
      >
        {children}
        {/* Transparent dismiss shield when row is open so tapping card closes it first */}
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
    alignItems: "flex-end",
    justifyContent: "center"
  },
  deleteBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 4
  },
  deleteText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "700"
  }
});
