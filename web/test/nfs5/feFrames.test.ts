/**
 * Кадри меню лише при зміні (fe/menuRoom.ts `sceneSignature`): 3D-кімната не перемальовується, поки підпис сцени
 * той самий; будь-яка видима зміна (рух вузла, камера, картинка щита, згасання, розмір) — новий підпис.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { sceneSignature } from '@nfs5/fe/menuRoom';

function room() {
  const scene = new THREE.Scene();
  const tex = new THREE.Texture();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: tex }));
  scene.add(mesh);
  const light = new THREE.DirectionalLight(0xffffff, 1);
  scene.add(light);
  const camera = new THREE.PerspectiveCamera(50, 2, 0.1, 100);
  camera.position.set(0, 1, 5);
  return { r: { scene, camera, fade: 1 }, mesh, tex, light };
}

describe('NFS5: підпис кадру 3D-кімнати меню', () => {
  it('нічого не змінилось — той самий підпис', () => {
    const { r } = room();
    expect(sceneSignature(r, 740, 360)).toBe(sceneSignature(r, 740, 360));
  });

  it('рух, камера, текстура, світло, згасання, видимість і розмір — інший підпис', () => {
    const { r, mesh, tex, light } = room();
    const changes: (() => void)[] = [
      () => mesh.position.x += 0.01,
      () => mesh.rotation.y += 0.01,
      () => r.camera.position.y += 0.01,
      () => tex.needsUpdate = true,
      () => light.intensity *= 0.5,
      () => r.fade = 0.5,
      () => mesh.visible = false,
    ];
    for (const change of changes) {
      const before = sceneSignature(r, 740, 360);
      change();
      expect(sceneSignature(r, 740, 360), change.toString()).not.toBe(before);
    }
    const s = sceneSignature(r, 740, 360);
    expect(sceneSignature(r, 812, 375)).not.toBe(s);
  });
});
