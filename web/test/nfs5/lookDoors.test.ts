import { describe, expect, it } from 'vitest';
import { GARAGE, GarageCar, garageZone, type GarageEvent } from '@nfs5/render/carDoors';
import type { CarScene } from '@nfs5/render/crpScene';

describe('гараж меню: зони й дверцята (0x4c0d10, 0x4c0eb0, 0x4c0520)', () => {
  it('зона за кутом повороту й x у віджеті 640', () => {
    expect(garageZone(0.05, 320, 0, 640)).toBe(4);
    expect(garageZone(0.95, 320, 0, 640)).toBe(4);
    expect(garageZone(0.5, 320, 0, 640)).toBe(3);
    // 0,6 < f ≤ 0,9: зліва капот, справа багажник, посередині дверцята 1.
    expect(garageZone(0.75, 50, 0, 640)).toBe(3);
    expect(garageZone(0.75, 600, 0, 640)).toBe(4);
    expect(garageZone(0.75, 320, 0, 640)).toBe(1);
    // 0,1 < f ≤ 0,4: навпаки, посередині дверцята 2.
    expect(garageZone(0.25, 50, 0, 640)).toBe(4);
    expect(garageZone(0.25, 600, 0, 640)).toBe(3);
    expect(garageZone(1.25, 320, 0, 640)).toBe(2);
  });

  it('дверцята: відчинити → у салон → назовні → зачинити', () => {
    const car = { joints: [] } as unknown as CarScene;
    const g = new GarageCar(car);
    const events: GarageEvent[] = [];
    g.onEvent = (e) => events.push(e);
    let t = 0;
    const run = (ticks: number) => {
      for (let i = 0; i < ticks; i++) g.update(++t);
    };
    expect(g.cursor(1)).toBe('door');
    g.click(1, t);
    run(GARAGE.doorOpenTicks + 1);
    expect(g.cursor(1)).toBe('zoomIn');
    g.click(1, t);
    expect(g.inside).toBe(true);
    expect(g.cursor(3)).toBe('zoomOut');
    run(GARAGE.cabinTicks);
    expect(g.zoom).toBe(1);
    // Клік раніше за 64 такти після входу — нічого.
    g.click(1, t);
    expect(g.inside).toBe(true);
    run(2);
    g.click(1, t);
    expect(g.inside).toBe(false);
    run(GARAGE.cabinTicks);
    expect(g.zoom).toBe(0);
    expect(g.cursor(1)).toBe('door');
    g.click(1, t);
    run(GARAGE.doorCloseTicks + 1);
    expect(events).toEqual(['doorOpen', 'doorShut']);
  });

  it('капот: повторний клік під час руху не приймається', () => {
    const g = new GarageCar({ joints: [] } as unknown as CarScene);
    const events: GarageEvent[] = [];
    g.onEvent = (e) => events.push(e);
    g.click(3, 0);
    g.update(10);
    g.click(3, 10);
    g.update(GARAGE.hoodTicks + 1);
    expect(events).toEqual(['hoodOpen']);
    g.click(3, GARAGE.hoodTicks + 1);
    g.update(2 * GARAGE.hoodTicks + 3);
    expect(events).toEqual(['hoodOpen', 'hoodShut']);
  });
});
