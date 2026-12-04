import React, { useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { colors } from '../theme';
import { logoFor, isDarkHex, avatarColor } from '../services/connectorLogos';

// One download per icon for the life of the app: url -> Promise<svg text | null>.
const cache = new Map();

function loadSvg(url) {
  if (!cache.has(url)) {
    cache.set(
      url,
      Promise.resolve()
        .then(() => fetch(url))
        .then((r) => (r.ok ? r.text() : null))
        .then((xml) => (typeof xml === 'string' && xml.includes('<svg') ? xml : null))
        .catch(() => null),
    );
  }
  return cache.get(url);
}

/**
 * Brand logo for a connector (simple-icons SVG tinted with the brand colour), falling back to
 * a coloured initial while loading, when the icon is unknown, or when it cannot be fetched.
 */
export default function ConnectorLogo({ connector, size = 32 }) {
  const logo = logoFor(connector?.id);
  const [xml, setXml] = useState(null);

  useEffect(() => {
    let alive = true;
    setXml(null);
    if (logo?.url) loadSvg(logo.url).then((x) => { if (alive) setXml(x); });
    return () => { alive = false; };
  }, [logo?.url]);

  const name = String(connector?.display_name || '?');
  const tint = avatarColor(name);
  const box = {
    height: size, width: size, borderRadius: Math.round(size / 4),
    alignItems: 'center', justifyContent: 'center',
  };

  if (!xml) {
    return (
      <View style={[box, { backgroundColor: tint + '26' }]}>
        <Text style={{ color: tint, fontSize: Math.round(size * 0.44), fontWeight: '600' }}>
          {name.charAt(0).toUpperCase()}
        </Text>
      </View>
    );
  }
  const icon = Math.round(size * 0.56);
  return (
    <View style={[box, { backgroundColor: colors.surfaceElevated }]}>
      <SvgXml xml={xml} width={icon} height={icon} fill={isDarkHex(logo.hex) ? colors.text : `#${logo.hex}`} />
    </View>
  );
}
