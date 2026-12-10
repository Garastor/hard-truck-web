/**
 * Кольори «як Direct3D»: NFS5 (Direct3D 6/7) множить текстуру на запечений колір кута й пише результат на екран без
 * гамма-перетворень — усі кольори в даних (текстури FSH, `df` трас, небо, туман) уже в кольорах екрана. Three.js
 * за замовчуванням вважає вихід лінійним і переводить його в sRGB: сцена світлішала й вицвітала (Alps — біла замість
 * синіх сутінків). Тож, як у HT2 (Docs/ht2/lighting.md), вимикаємо керування кольором і пишемо лінійний вихід.
 *
 * Викликати до створення матеріалів і текстур (ColorManagement — глобальний перемикач Three.js), один раз на запуск
 * гри: переглядач (`ui/viewer.ts`) і їзда (`drive.ts`).
 */
import * as THREE from 'three';

export function useScreenColors(renderer: THREE.WebGLRenderer): void {
  THREE.ColorManagement.enabled = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
}
