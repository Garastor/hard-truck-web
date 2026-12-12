/**
 * Відсікання статей траси оклюдерами `Vis ` (re/notes/nfs5/look.md §6т; 0x47fb40 → 0x488b50, 0x489cc0): стаття, у якої
 * відрізок «центр → камера» в плані XZ перетинає стіну, не малюється зовсім. Геометрія траси злита за матеріалами й
 * клітинками, тож відсікання — у вершинному шейдері: атрибут `trackArt` (номер статті + 1; 0 — завжди видно) і
 * текстура видимості статей (1 байт на статтю), яку CPU перераховує, коли камера зрушила.
 *
 * Відступ від оригіналу: перевіряються всі стіни (оригінал щокадру вимикає стіни, далі від центру п'ятикутника
 * огляду, ніж його радіус, і для частини екземплярів — лише стіни з A.y ≠ 0); центр статті — центр габариту вершин.
 */
import * as THREE from 'three';
import { occluded } from './trackFlares';

const ROW = 1024;
/** Перерахунок, коли камера зрушила далі, м. */
const STEP = 0.5;

export interface ArticleVisibility {
  /** Підключити до матеріалу траси (ланцюжком до наявного onBeforeCompile). */
  attach(material: THREE.Material): void;
  /** Щокадру: позиція камери (світ порту). */
  update(x: number, z: number): void;
  /** Скільки статей сховано зараз. */
  hidden(): number;
  /** Вимкнути відсікання (налагодження: `nfs5drive.trackScene.occlusion.enabled = false`). */
  enabled: boolean;
}

/** `centers` — x, z центрів статей (світ порту) по номерах; `occ` — стіни (trackOccluders). */
export function articleVisibility(centers: Float32Array, occ: Float32Array): ArticleVisibility {
  const n = centers.length / 2;
  const rows = Math.max(1, Math.ceil((n + 1) / ROW));
  const data = new Uint8Array(ROW * rows).fill(255);
  const texture = new THREE.DataTexture(data, ROW, rows, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  const uniform = { value: texture };
  let lastX = Infinity;
  let lastZ = Infinity;
  let hiddenCount = 0;
  let on = true;
  return {
    get enabled() {
      return on;
    },
    set enabled(v: boolean) {
      on = v;
      lastX = Infinity;
    },
    attach(material) {
      const prev = material.onBeforeCompile;
      const key = material.customProgramCacheKey();
      material.customProgramCacheKey = () => `${key}|nfs5-art-vis`;
      material.onBeforeCompile = (shader, renderer) => {
        prev.call(material, shader, renderer);
        shader.uniforms.trackArtVis = uniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float trackArt;\nuniform highp sampler2D trackArtVis;')
          .replace(
            '#include <project_vertex>',
            `#include <project_vertex>\n{ int ta = int( trackArt + 0.5 ); if ( texelFetch( trackArtVis, ivec2( ta % ${ROW}, ta / ${ROW} ), 0 ).r < 0.5 ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); }`,
          );
      };
      material.needsUpdate = true;
    },
    update(x, z) {
      if (Math.hypot(x - lastX, z - lastZ) < STEP) return;
      lastX = x;
      lastZ = z;
      hiddenCount = 0;
      for (let i = 0; i < n; i++) {
        const hide = on && occluded(occ, x, z, centers[i * 2], centers[i * 2 + 1]);
        data[i + 1] = hide ? 0 : 255;
        if (hide) hiddenCount++;
      }
      texture.needsUpdate = true;
    },
    hidden: () => hiddenCount,
  };
}
