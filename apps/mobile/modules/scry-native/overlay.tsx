import { useEffect, useState } from 'react';
import { AppRegistry, Button, Text, View } from 'react-native';

import { ScryNative, type LaunchPayload } from './index';

// S8: заглушка шторки; настоящая — scry-0ow.10. Метка SCRY_S8 — для замера времени до интерактивности.
function ScryOverlay() {
  const [p, setP] = useState<LaunchPayload | null>(null);
  useEffect(() => {
    const sub = ScryNative.addLaunchListener(setP);
    ScryNative.getLaunchPayload().then((v) => {
      setP(v);
      console.log(`SCRY_S8 interactive t=${Date.now()}`);
    });
    return () => sub.remove();
  }, []);
  return (
    <View style={{ flex: 1, justifyContent: 'flex-end' }}>
      <View style={{ backgroundColor: '#fff', padding: 24, minHeight: 240 }}>
        <Text style={{ color: '#000' }}>{p ? `${p.source}: ${p.text ?? ''}` : '...'}</Text>
        <Button title="Закрыть" onPress={() => ScryNative.finishOverlay()} />
      </View>
    </View>
  );
}

AppRegistry.registerComponent('ScryOverlay', () => ScryOverlay);
