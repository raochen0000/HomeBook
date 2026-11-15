import { Text, View } from 'react-native';

export function SummaryStat({
  label,
  value,
  color,
  labelColor,
  highlight,
  fontSize = 18,
}: {
  label: string;
  value: string;
  color: string;
  labelColor: string;
  highlight?: string;
  fontSize?: number;
}) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 8 }}>
      <Text style={{ color: labelColor, fontSize: 15 }}>{label}</Text>
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.65}
        numberOfLines={1}
        style={{
          alignSelf: 'stretch',
          textAlign: 'center',
          color,
          fontSize,
          fontWeight: '700',
          paddingVertical: 8,
          paddingHorizontal: 2,
          backgroundColor: highlight,
          borderRadius: 8,
        }}
      >
        {value}
      </Text>
    </View>
  );
}
