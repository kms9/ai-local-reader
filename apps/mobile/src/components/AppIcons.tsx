import React from "react";
import { StyleSheet, View } from "react-native";

export type AppIconName =
  | "library"
  | "folder"
  | "settings"
  | "search"
  | "plus"
  | "clipboard"
  | "headphones"
  | "book"
  | "edit"
  | "play"
  | "pause"
  | "prev"
  | "next"
  | "chevron-left"
  | "chevron-down"
  | "chevron-right"
  | "close"
  | "trash"
  | "check"
  | "list"
  | "timer"
  | "speed"
  | "voice"
  | "subtitles"
  | "sun"
  | "moon"
  | "refresh"
  | "music"
  | "file"
  | "folder-plus"
  | "checklist"
  | "arrow-up"
  | "pin"
  | "more"
  | "keyboard-down";

interface AppIconProps {
  name: AppIconName;
  size?: number;
  color: string;
  strokeWidth?: number;
}

/**
 * Zero-dependency, pixel-aligned monochrome geometric icon set for consistent
 * stroke weight across Android devices without native SVG/font build risks.
 */
export function AppIcon({ name, size = 20, color, strokeWidth = 1.85 }: AppIconProps) {
  const s = size;
  const sw = strokeWidth;

  switch (name) {
    case "library":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.78,
              height: s * 0.74,
              borderRadius: s * 0.14,
              borderWidth: sw,
              borderColor: color,
              justifyContent: "space-evenly",
              paddingHorizontal: s * 0.12
            }}
          >
            <View style={{ height: sw, backgroundColor: color, borderRadius: 1 }} />
            <View style={{ height: sw, width: "78%", backgroundColor: color, borderRadius: 1 }} />
            <View style={{ height: sw, width: "60%", backgroundColor: color, borderRadius: 1 }} />
          </View>
        </View>
      );

    case "folder":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.84, height: s * 0.72, justifyContent: "flex-end" }}>
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: s * 0.36,
                height: s * 0.24,
                borderTopLeftRadius: s * 0.1,
                borderTopRightRadius: s * 0.1,
                borderWidth: sw,
                borderBottomWidth: 0,
                borderColor: color
              }}
            />
            <View
              style={{
                width: s * 0.84,
                height: s * 0.56,
                borderRadius: s * 0.12,
                borderTopLeftRadius: 2,
                borderWidth: sw,
                borderColor: color
              }}
            />
          </View>
        </View>
      );

    case "folder-plus":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.84, height: s * 0.72, justifyContent: "flex-end" }}>
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: s * 0.34,
                height: s * 0.22,
                borderTopLeftRadius: s * 0.08,
                borderTopRightRadius: s * 0.08,
                borderWidth: sw,
                borderBottomWidth: 0,
                borderColor: color
              }}
            />
            <View
              style={{
                width: s * 0.84,
                height: s * 0.56,
                borderRadius: s * 0.12,
                borderTopLeftRadius: 2,
                borderWidth: sw,
                borderColor: color,
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <View style={{ width: s * 0.28, height: sw, backgroundColor: color, borderRadius: 1 }} />
              <View
                style={{
                  position: "absolute",
                  width: sw,
                  height: s * 0.28,
                  backgroundColor: color,
                  borderRadius: 1
                }}
              />
            </View>
          </View>
        </View>
      );

    case "settings":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.68,
              height: s * 0.68,
              borderRadius: s * 0.34,
              borderWidth: sw,
              borderColor: color,
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            <View
              style={{
                width: s * 0.24,
                height: s * 0.24,
                borderRadius: s * 0.12,
                borderWidth: sw,
                borderColor: color
              }}
            />
          </View>
          {[0, 45, 90, 135].map((deg) => (
            <View
              key={deg}
              style={{
                position: "absolute",
                width: sw,
                height: s * 0.9,
                alignItems: "center",
                justifyContent: "space-between",
                transform: [{ rotate: `${deg}deg` }]
              }}
            >
              <View style={{ width: sw, height: s * 0.14, backgroundColor: color, borderRadius: 1 }} />
              <View style={{ width: sw, height: s * 0.14, backgroundColor: color, borderRadius: 1 }} />
            </View>
          ))}
        </View>
      );

    case "search":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.56,
              height: s * 0.56,
              borderRadius: s * 0.28,
              borderWidth: sw,
              borderColor: color,
              transform: [{ translateX: -s * 0.08 }, { translateY: -s * 0.08 }]
            }}
          />
          <View
            style={{
              position: "absolute",
              width: s * 0.3,
              height: sw,
              backgroundColor: color,
              borderRadius: 1,
              right: s * 0.09,
              bottom: s * 0.18,
              transform: [{ rotate: "45deg" }]
            }}
          />
        </View>
      );

    case "plus":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ width: s * 0.64, height: sw, backgroundColor: color, borderRadius: 1 }} />
          <View
            style={{
              position: "absolute",
              width: sw,
              height: s * 0.64,
              backgroundColor: color,
              borderRadius: 1
            }}
          />
        </View>
      );

    case "close":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.64,
              height: sw,
              backgroundColor: color,
              borderRadius: 1,
              transform: [{ rotate: "45deg" }]
            }}
          />
          <View
            style={{
              position: "absolute",
              width: s * 0.64,
              height: sw,
              backgroundColor: color,
              borderRadius: 1,
              transform: [{ rotate: "-45deg" }]
            }}
          />
        </View>
      );

    case "clipboard":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.66,
              height: s * 0.78,
              borderRadius: s * 0.12,
              borderWidth: sw,
              borderColor: color,
              marginTop: s * 0.08,
              alignItems: "center",
              justifyContent: "center",
              gap: s * 0.11
            }}
          >
            <View style={{ width: s * 0.34, height: sw, backgroundColor: color, borderRadius: 1 }} />
            <View style={{ width: s * 0.24, height: sw, backgroundColor: color, borderRadius: 1 }} />
          </View>
          <View
            style={{
              position: "absolute",
              top: s * 0.05,
              width: s * 0.34,
              height: s * 0.18,
              borderRadius: s * 0.07,
              borderWidth: sw,
              borderColor: color,
              backgroundColor: "transparent"
            }}
          />
        </View>
      );

    case "headphones":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.74,
              height: s * 0.56,
              borderTopLeftRadius: s * 0.37,
              borderTopRightRadius: s * 0.37,
              borderWidth: sw,
              borderBottomWidth: 0,
              borderColor: color,
              marginBottom: s * 0.14
            }}
          />
          <View
            style={{
              position: "absolute",
              bottom: s * 0.14,
              left: s * 0.12,
              width: s * 0.22,
              height: s * 0.32,
              borderRadius: s * 0.08,
              borderWidth: sw,
              borderColor: color
            }}
          />
          <View
            style={{
              position: "absolute",
              bottom: s * 0.14,
              right: s * 0.12,
              width: s * 0.22,
              height: s * 0.32,
              borderRadius: s * 0.08,
              borderWidth: sw,
              borderColor: color
            }}
          />
        </View>
      );

    case "book":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View
              style={{
                width: s * 0.4,
                height: s * 0.64,
                borderTopLeftRadius: s * 0.08,
                borderBottomLeftRadius: s * 0.08,
                borderTopRightRadius: s * 0.12,
                borderWidth: sw,
                borderRightWidth: sw * 0.6,
                borderColor: color
              }}
            />
            <View
              style={{
                width: s * 0.4,
                height: s * 0.64,
                borderTopRightRadius: s * 0.08,
                borderBottomRightRadius: s * 0.08,
                borderTopLeftRadius: s * 0.12,
                borderWidth: sw,
                borderLeftWidth: sw * 0.6,
                borderColor: color
              }}
            />
          </View>
        </View>
      );

    case "edit":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.24,
              height: s * 0.68,
              borderRadius: s * 0.06,
              borderWidth: sw,
              borderColor: color,
              transform: [{ rotate: "45deg" }]
            }}
          />
          <View
            style={{
              position: "absolute",
              left: s * 0.14,
              bottom: s * 0.14,
              width: s * 0.68,
              height: sw,
              backgroundColor: color,
              borderRadius: 1,
              opacity: 0.45
            }}
          />
        </View>
      );

    case "play":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: 0,
              height: 0,
              marginLeft: s * 0.14,
              borderTopWidth: s * 0.34,
              borderBottomWidth: s * 0.34,
              borderLeftWidth: s * 0.56,
              borderTopColor: "transparent",
              borderBottomColor: "transparent",
              borderLeftColor: color
            }}
          />
        </View>
      );

    case "pause":
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: "row", gap: s * 0.16 }]}>
          <View
            style={{
              width: s * 0.2,
              height: s * 0.62,
              borderRadius: s * 0.06,
              backgroundColor: color
            }}
          />
          <View
            style={{
              width: s * 0.2,
              height: s * 0.62,
              borderRadius: s * 0.06,
              backgroundColor: color
            }}
          />
        </View>
      );

    case "prev":
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: "row", gap: s * 0.06 }]}>
          <View
            style={{
              width: sw * 1.15,
              height: s * 0.54,
              borderRadius: 1,
              backgroundColor: color
            }}
          />
          <View
            style={{
              width: 0,
              height: 0,
              borderTopWidth: s * 0.27,
              borderBottomWidth: s * 0.27,
              borderRightWidth: s * 0.42,
              borderTopColor: "transparent",
              borderBottomColor: "transparent",
              borderRightColor: color
            }}
          />
        </View>
      );

    case "next":
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: "row", gap: s * 0.06 }]}>
          <View
            style={{
              width: 0,
              height: 0,
              borderTopWidth: s * 0.27,
              borderBottomWidth: s * 0.27,
              borderLeftWidth: s * 0.42,
              borderTopColor: "transparent",
              borderBottomColor: "transparent",
              borderLeftColor: color
            }}
          />
          <View
            style={{
              width: sw * 1.15,
              height: s * 0.54,
              borderRadius: 1,
              backgroundColor: color
            }}
          />
        </View>
      );

    case "chevron-left":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.42,
              height: s * 0.42,
              borderLeftWidth: sw * 1.1,
              borderBottomWidth: sw * 1.1,
              borderColor: color,
              marginLeft: s * 0.14,
              transform: [{ rotate: "45deg" }]
            }}
          />
        </View>
      );

    case "chevron-right":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.38,
              height: s * 0.38,
              borderRightWidth: sw * 1.1,
              borderTopWidth: sw * 1.1,
              borderColor: color,
              marginRight: s * 0.12,
              transform: [{ rotate: "45deg" }]
            }}
          />
        </View>
      );

    case "chevron-down":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.42,
              height: s * 0.42,
              borderRightWidth: sw * 1.1,
              borderBottomWidth: sw * 1.1,
              borderColor: color,
              marginBottom: s * 0.14,
              transform: [{ rotate: "45deg" }]
            }}
          />
        </View>
      );

    case "more":
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: "row", gap: s * 0.14 }]}>
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={{
                width: sw * 1.35,
                height: sw * 1.35,
                borderRadius: sw,
                backgroundColor: color
              }}
            />
          ))}
        </View>
      );

    case "pin":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              position: "absolute",
              top: s * 0.14,
              width: s * 0.54,
              height: sw,
              backgroundColor: color,
              borderRadius: 1
            }}
          />
          <View
            style={{
              width: s * 0.34,
              height: s * 0.34,
              borderLeftWidth: sw,
              borderTopWidth: sw,
              borderColor: color,
              position: "absolute",
              top: s * 0.36,
              transform: [{ rotate: "45deg" }]
            }}
          />
          <View
            style={{
              width: sw,
              height: s * 0.44,
              backgroundColor: color,
              borderRadius: 1,
              marginTop: s * 0.24
            }}
          />
        </View>
      );

    case "arrow-up":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.34,
              height: s * 0.34,
              borderLeftWidth: sw,
              borderTopWidth: sw,
              borderColor: color,
              position: "absolute",
              top: s * 0.2,
              transform: [{ rotate: "45deg" }]
            }}
          />
          <View
            style={{
              width: sw,
              height: s * 0.56,
              backgroundColor: color,
              borderRadius: 1,
              marginTop: s * 0.08
            }}
          />
        </View>
      );

    case "trash":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.72,
              height: sw,
              backgroundColor: color,
              borderRadius: 1,
              marginBottom: s * 0.08
            }}
          />
          <View
            style={{
              width: s * 0.54,
              height: s * 0.54,
              borderBottomLeftRadius: s * 0.1,
              borderBottomRightRadius: s * 0.1,
              borderWidth: sw,
              borderTopWidth: 0,
              borderColor: color,
              flexDirection: "row",
              justifyContent: "space-evenly",
              alignItems: "center",
              paddingBottom: s * 0.06
            }}
          >
            <View style={{ width: sw * 0.85, height: s * 0.26, backgroundColor: color, borderRadius: 1 }} />
            <View style={{ width: sw * 0.85, height: s * 0.26, backgroundColor: color, borderRadius: 1 }} />
          </View>
        </View>
      );

    case "check":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.56,
              height: s * 0.3,
              borderLeftWidth: sw * 1.15,
              borderBottomWidth: sw * 1.15,
              borderColor: color,
              marginBottom: s * 0.1,
              transform: [{ rotate: "-45deg" }]
            }}
          />
        </View>
      );

    case "list":
      return (
        <View style={[styles.box, { width: s, height: s, gap: s * 0.16 }]}>
          {[0.72, 0.72, 0.52].map((w, i) => (
            <View
              key={i}
              style={{
                width: s * w,
                height: sw,
                backgroundColor: color,
                borderRadius: 1,
                alignSelf: "flex-start",
                marginLeft: s * 0.14
              }}
            />
          ))}
        </View>
      );

    case "timer":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.26,
              height: sw,
              backgroundColor: color,
              borderRadius: 1,
              marginBottom: s * 0.06
            }}
          />
          <View
            style={{
              width: s * 0.68,
              height: s * 0.68,
              borderRadius: s * 0.34,
              borderWidth: sw,
              borderColor: color,
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            <View
              style={{
                position: "absolute",
                width: sw,
                height: s * 0.22,
                backgroundColor: color,
                borderRadius: 1,
                top: s * 0.12
              }}
            />
            <View
              style={{
                position: "absolute",
                width: s * 0.18,
                height: sw,
                backgroundColor: color,
                borderRadius: 1,
                right: s * 0.14
              }}
            />
          </View>
        </View>
      );

    case "speed":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.78,
              height: s * 0.44,
              borderTopLeftRadius: s * 0.39,
              borderTopRightRadius: s * 0.39,
              borderWidth: sw,
              borderBottomWidth: 0,
              borderColor: color,
              alignItems: "center",
              justifyContent: "flex-end"
            }}
          >
            <View
              style={{
                width: sw,
                height: s * 0.28,
                backgroundColor: color,
                borderRadius: 1,
                transform: [{ translateY: s * 0.04 }, { rotate: "35deg" }]
              }}
            />
          </View>
          <View
            style={{
              width: s * 0.16,
              height: s * 0.16,
              borderRadius: s * 0.08,
              backgroundColor: color,
              marginTop: -s * 0.05
            }}
          />
        </View>
      );

    case "voice":
      return (
        <View style={[styles.box, { width: s, height: s, flexDirection: "row", gap: s * 0.1 }]}>
          {[0.34, 0.66, 0.84, 0.56, 0.3].map((h, i) => (
            <View
              key={i}
              style={{
                width: sw,
                height: s * h,
                borderRadius: sw,
                backgroundColor: color
              }}
            />
          ))}
        </View>
      );

    case "subtitles":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.82,
              height: s * 0.64,
              borderRadius: s * 0.13,
              borderWidth: sw,
              borderColor: color,
              justifyContent: "flex-end",
              padding: s * 0.12,
              gap: s * 0.09
            }}
          >
            <View style={{ flexDirection: "row", gap: s * 0.08 }}>
              <View style={{ flex: 2, height: sw, backgroundColor: color, borderRadius: 1 }} />
              <View style={{ flex: 1, height: sw, backgroundColor: color, borderRadius: 1 }} />
            </View>
            <View style={{ flexDirection: "row", gap: s * 0.08 }}>
              <View style={{ flex: 1, height: sw, backgroundColor: color, borderRadius: 1 }} />
              <View style={{ flex: 2, height: sw, backgroundColor: color, borderRadius: 1 }} />
            </View>
          </View>
        </View>
      );

    case "sun":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.42,
              height: s * 0.42,
              borderRadius: s * 0.21,
              borderWidth: sw,
              borderColor: color
            }}
          />
          {[0, 45, 90, 135].map((deg) => (
            <View
              key={deg}
              style={{
                position: "absolute",
                width: sw,
                height: s * 0.86,
                justifyContent: "space-between",
                transform: [{ rotate: `${deg}deg` }]
              }}
            >
              <View style={{ width: sw, height: s * 0.14, backgroundColor: color, borderRadius: 1 }} />
              <View style={{ width: sw, height: s * 0.14, backgroundColor: color, borderRadius: 1 }} />
            </View>
          ))}
        </View>
      );

    case "moon":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.66,
              height: s * 0.66,
              borderRadius: s * 0.33,
              borderWidth: sw,
              borderColor: color,
              borderTopColor: "transparent",
              borderRightColor: "transparent",
              transform: [{ rotate: "35deg" }]
            }}
          />
        </View>
      );

    case "refresh":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.66,
              height: s * 0.66,
              borderRadius: s * 0.33,
              borderWidth: sw,
              borderColor: color,
              borderRightColor: "transparent"
            }}
          />
          <View
            style={{
              position: "absolute",
              right: s * 0.14,
              top: s * 0.2,
              width: s * 0.22,
              height: s * 0.22,
              borderRightWidth: sw,
              borderBottomWidth: sw,
              borderColor: color
            }}
          />
        </View>
      );

    case "music":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              position: "absolute",
              top: s * 0.18,
              left: s * 0.34,
              right: s * 0.18,
              height: sw * 1.2,
              backgroundColor: color,
              borderRadius: 1,
              transform: [{ rotate: "-10deg" }]
            }}
          />
          <View
            style={{
              position: "absolute",
              left: s * 0.34,
              top: s * 0.22,
              width: sw,
              height: s * 0.5,
              backgroundColor: color
            }}
          />
          <View
            style={{
              position: "absolute",
              right: s * 0.18,
              top: s * 0.18,
              width: sw,
              height: s * 0.46,
              backgroundColor: color
            }}
          />
          <View
            style={{
              position: "absolute",
              left: s * 0.16,
              bottom: s * 0.18,
              width: s * 0.24,
              height: s * 0.2,
              borderRadius: s * 0.1,
              backgroundColor: color
            }}
          />
          <View
            style={{
              position: "absolute",
              right: s * 0.18,
              bottom: s * 0.24,
              width: s * 0.24,
              height: s * 0.2,
              borderRadius: s * 0.1,
              backgroundColor: color
            }}
          />
        </View>
      );

    case "file":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.64,
              height: s * 0.78,
              borderRadius: s * 0.11,
              borderWidth: sw,
              borderColor: color,
              justifyContent: "center",
              paddingHorizontal: s * 0.12,
              gap: s * 0.1
            }}
          >
            <View style={{ height: sw, backgroundColor: color, borderRadius: 1 }} />
            <View style={{ height: sw, width: "75%", backgroundColor: color, borderRadius: 1 }} />
          </View>
        </View>
      );

    case "checklist":
      return (
        <View style={[styles.box, { width: s, height: s }]}>
          <View
            style={{
              width: s * 0.74,
              height: s * 0.74,
              borderRadius: s * 0.16,
              borderWidth: sw,
              borderColor: color,
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            <View
              style={{
                width: s * 0.36,
                height: s * 0.2,
                borderLeftWidth: sw,
                borderBottomWidth: sw,
                borderColor: color,
                marginBottom: s * 0.06,
                transform: [{ rotate: "-45deg" }]
              }}
            />
          </View>
        </View>
      );

    case "keyboard-down":
      return (
        <View style={[styles.box, { width: s, height: s, gap: s * 0.08 }]}>
          <View
            style={{
              width: s * 0.74,
              height: s * 0.42,
              borderRadius: s * 0.08,
              borderWidth: sw,
              borderColor: color
            }}
          />
          <View
            style={{
              width: s * 0.26,
              height: s * 0.26,
              borderRightWidth: sw,
              borderBottomWidth: sw,
              borderColor: color,
              transform: [{ rotate: "45deg" }]
            }}
          />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  box: {
    alignItems: "center",
    justifyContent: "center"
  }
});
