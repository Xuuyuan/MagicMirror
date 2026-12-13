import { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { TextInput } from 'react-native-paper';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { hexToHsv, hsvToHex, radius, spacing, type Hsv } from './theme';

const hueStops = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'];
const hexPattern = /^#?([0-9a-f]{6})$/i;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function ThemeColorPicker({
  initialHex,
  onChange,
}: {
  initialHex: string;
  onChange: (hex: string | undefined) => void;
}) {
  const { height } = useWindowDimensions();
  const areaSize = useRef({ width: 0, height: 0 });
  const hueWidth = useRef(0);
  const [color, setColor] = useState(() => hexToHsv(initialHex));
  const [input, setInput] = useState(initialHex.toUpperCase());
  const hex = hsvToHex(color).toUpperCase();

  function selectColor(next: Hsv) {
    const nextHex = hsvToHex(next).toUpperCase();
    setColor(next);
    setInput(nextHex);
    onChange(nextHex);
  }

  function changeInput(text: string) {
    setInput(text);
    const digits = hexPattern.exec(text.trim())?.[1];
    const nextHex = digits ? `#${digits.toUpperCase()}` : undefined;
    if (nextHex) setColor(hexToHsv(nextHex));
    onChange(nextHex);
  }

  function pickShade({ nativeEvent }: GestureResponderEvent) {
    const { width, height: areaHeight } = areaSize.current;
    if (!width || !areaHeight) return;
    selectColor({
      ...color,
      s: clamp(nativeEvent.locationX / width),
      v: 1 - clamp(nativeEvent.locationY / areaHeight),
    });
  }

  function pickHue({ nativeEvent }: GestureResponderEvent) {
    if (hueWidth.current) {
      selectColor({ ...color, h: clamp(nativeEvent.locationX / hueWidth.current) * 360 });
    }
  }

  return (
    <View style={styles.picker}>
      <View
        style={[styles.surface, { height: Math.min(180, height * 0.3) }]}
        onLayout={({ nativeEvent }) => {
          areaSize.current = nativeEvent.layout;
        }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={pickShade}
        onResponderMove={pickShade}
        onResponderTerminationRequest={() => false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="饱和度和明度"
        accessibilityValue={{
          text: `饱和度 ${Math.round(color.s * 100)}%，明度 ${Math.round(color.v * 100)}%`,
        }}
        accessibilityActions={[
          { name: 'increment', label: '提高明度' },
          { name: 'decrement', label: '降低明度' },
          { name: 'increaseSaturation', label: '提高饱和度' },
          { name: 'decreaseSaturation', label: '降低饱和度' },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          switch (nativeEvent.actionName) {
            case 'increment':
              selectColor({ ...color, v: clamp(color.v + 0.05) });
              break;
            case 'decrement':
              selectColor({ ...color, v: clamp(color.v - 0.05) });
              break;
            case 'increaseSaturation':
              selectColor({ ...color, s: clamp(color.s + 0.05) });
              break;
            case 'decreaseSaturation':
              selectColor({ ...color, s: clamp(color.s - 0.05) });
              break;
          }
        }}
      >
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id="saturation" x1="0%" y1="0%" x2="100%" y2="0%">
              <Stop offset="0" stopColor="#fff" />
              <Stop offset="1" stopColor={hsvToHex({ h: color.h, s: 1, v: 1 })} />
            </LinearGradient>
            <LinearGradient id="brightness" x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset="0" stopColor="#000" stopOpacity={0} />
              <Stop offset="1" stopColor="#000" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#saturation)" />
          <Rect width="100%" height="100%" fill="url(#brightness)" />
        </Svg>
        <View
          pointerEvents="none"
          style={[styles.marker, { left: `${color.s * 100}%`, top: `${(1 - color.v) * 100}%` }]}
        />
      </View>
      <View
        style={[styles.surface, styles.hue]}
        onLayout={({ nativeEvent }) => {
          hueWidth.current = nativeEvent.layout.width;
        }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={pickHue}
        onResponderMove={pickHue}
        onResponderTerminationRequest={() => false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="色相"
        accessibilityValue={{ min: 0, max: 360, now: Math.round(color.h) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'increment' || nativeEvent.actionName === 'decrement') {
            const step = nativeEvent.actionName === 'increment' ? 15 : -15;
            selectColor({ ...color, h: Math.max(0, Math.min(360, color.h + step)) });
          }
        }}
      >
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id="hue" x1="0%" y1="0%" x2="100%" y2="0%">
              {hueStops.map((stopColor, index) => (
                <Stop key={index} offset={index / (hueStops.length - 1)} stopColor={stopColor} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#hue)" />
        </Svg>
        <View
          pointerEvents="none"
          style={[styles.marker, { left: `${(color.h / 360) * 100}%`, top: '50%' }]}
        />
      </View>
      <View style={styles.preview}>
        <View style={[styles.swatch, { backgroundColor: hex }]} />
        <TextInput
          mode="outlined"
          dense
          label="十六进制色值"
          accessibilityLabel="十六进制色值"
          placeholder="#0B57D0"
          value={input}
          onChangeText={changeInput}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={7}
          error={input.trim().length > 0 && !hexPattern.test(input.trim())}
          style={styles.input}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { gap: spacing.md },
  surface: { borderRadius: radius.sm, overflow: 'hidden' },
  hue: { height: 36 },
  marker: {
    position: 'absolute',
    width: 18,
    height: 18,
    marginLeft: -9,
    marginTop: -9,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#fff',
    backgroundColor: 'rgba(0,0,0,0.24)',
  },
  preview: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: { flex: 1 },
  swatch: {
    width: 24,
    height: 24,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#888',
  },
});
