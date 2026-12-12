import { describe, expect, it } from 'vitest';
import { NFS5_FILES } from '../../src/games/nfs5/files';

/** Імпорт на телефон: шлях з архіву й шлях читання гри дають той самий ключ (files.ts anyGameFile). */
describe('NFS5: усі файли GameData і FEData на пристрій', () => {
  const c = NFS5_FILES.canonical;
  it('шлях з архіву = шлях читання', () => {
    expect(c('Need For Speed - Porsche Unleashed/GameData/Track/animdefs.txt')).toBe(c('Track/animdefs.txt'));
    expect(c('Need For Speed - Porsche Unleashed\\GameData\\DashHud\\radar.fsh')).toBe(c('DashHud/radar.fsh'));
    expect(c('NFS/FEData/Movies/er3pc-av.mad')).toBe(c('FEData/Movies/er3pc-av.mad'));
    expect(c('FEData/Movies/er3pc-av.mad')).toBe('any/fedata/movies/er3pc-av.mad');
  });
  it('потрібні файли — під своїми ключами', () => {
    expect(c('X/GameData/Track/alps.crp')).toBe('Track/alps.crp');
  });
  it('решта тек гри — не імпортується', () => {
    for (const p of ['NFS/media/SoundTrack/a.mp3', 'NFS/SaveData/2Taras.sav', 'NFS/Porsche.exe', 'NFS/Drivers/x.inf', 'readme.txt'])
      expect(c(p)).toBeNull();
  });
});
