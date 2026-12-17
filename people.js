/* Animated city people: Mixamo characters (Adobe, free) + idle/walk/run clips. */
import * as THREE from './three.module.min.js';
import { cloneSkinned, retargetHipHeight, loadMarketCast } from './hero.js?v=a2331e8f5865';

export const loadPeople = loadMarketCast;

export function makePerson(P_, gender) {
  const src = gender === 'female' ? P_.female : P_.male;
  const inner = cloneSkinned(src);
  inner.traverse(n => { if (n.name) n.name = n.name.replace(/^mixamorig\d*:?/, 'mixamorig'); });
  const root = new THREE.Group(); root.add(inner);
  inner.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(inner);
  const H = bb.max.y - bb.min.y || 1.8, sc = (gender === 'female' ? 1.68 : 1.8) / H;
  inner.scale.multiplyScalar(sc); inner.position.y -= bb.min.y * sc;
  inner.traverse(m => { if (m.isMesh || m.isSkinnedMesh) { m.castShadow = true; m.frustumCulled = false; if (m.material) { m.material = m.material.clone(); m.material.roughness = .75; m.material.metalness = 0; const mn = (m.material.name || '').toLowerCase(); if (gender !== 'female') { if (mn.includes('top') || mn.includes('bottom')) { m.material.map = null; m.material.color.set(0xfffdf7); } else if (mn.includes('shoe')) { m.material.map = null; m.material.color.set(0x6b4a2a); } } } } });
  const mixer = new THREE.AnimationMixer(inner);
  const acts = {}; const hipBind=inner.getObjectByName('mixamorigHips')?.position.clone();
  const play = (n, ts = 1) => { const c = P_.clips[n]; if (!c) return; const a = acts[n] || (acts[n] = mixer.clipAction(retargetHipHeight(c,hipBind))); a.setLoop(THREE.LoopRepeat, Infinity); a.timeScale = ts; a.play(); };
  return { root, mixer, play, update: dt => mixer.update(dt) };
}
