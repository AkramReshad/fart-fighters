// Every effects plate has three rows of four. The first is a vent stream
// drawn from left to right, then two rows of fighter-specific props or gas.
(function () {
  const { GY, M, PK } = FF.sim;
  const age = FF.cels.projectileAge;
  const quarter = Math.PI / 2;
  function sprite(c, art, n, x, y, width, stretch = 1, angle = 0) {
    const scale = width / 200;
    art.effect(c, 'effects', (n - 1) * 2, x, y, angle, Math.abs(scale) * stretch, scale);
  }
  function cycle(p, rate = 2) { return Math.floor(age(p) / rate) % 4; }
  function fade(p, ticks = 6) { return Math.min(1, p.life / ticks); }
  function flying(first, width, rate = 2) {
    return (c, p, art) => {
      const dir = p.vx < 0 ? -1 : 1;
      const angle = Math.atan2(p.vy, Math.abs(p.vx)) * dir;
      const size = Math.min(1, .26 + age(p) * .19);
      // A fork uses the jet row. Its pivot is at the inlet.
      const back = first === 1 ? width * .46 * size * dir : 0;
      sprite(c, art, first + cycle(p, rate), p.x - Math.cos(angle) * back, p.y - Math.sin(angle) * back, width * dir * size, 1, angle);
    };
  }
  function line(c, color, weight, x, y, u, v) {
    c.beginPath(); c.moveTo(x, y); c.lineTo(u, v);
    c.strokeStyle = color; c.lineWidth = weight; c.lineCap = 'round'; c.stroke();
  }
  function hoop(c, x, y, rx, ry, color, weight) {
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    c.strokeStyle = color; c.lineWidth = weight; c.stroke();
  }
  function streak(c, p, art, start, color) {
    const dir = Math.sign(p.vx), x = p.x - dir * p.w / 2;
    const pulse = .88 + .1 * Math.sin(age(p) * 1.4);
    c.globalAlpha *= fade(p);
    const height = Math.min(p.h, p.w * .57);
    sprite(c, art, start + [2,3,2,1][cycle(p)], x, p.y, dir * p.w, pulse * height * 1.36 / p.w);
    c.globalAlpha *= .8;
    for (let j = 0; j < 9; j++) {
      const u = (age(p) * 39 + 97 * j) % p.w;
      const y = p.y + Math.sin(j * 5 + p.t * .04) * u / p.w * height * .36;
      line(c, color, 2 + j % 4, x + dir * Math.max(0, u - 66), p.y + (y - p.y) * Math.max(0, 1 - 66 / (u || 1)), x + dir * u, y);
    }
  }

  // [start, end, length, angle in degrees]. Angle zero is toward the rival.
  // One clock drives the outlet, the flash and the simulation's live frames.
  const streams = {
    pin_sn: [[12,18,90,-4],[22,28,100,10]], pin_ss: [[8,26,202,174]],
    pin_sd: [[8,19,200,102]], pin_sb: [[13,21,105,34]], pin_sx: [[20,64,180,-4]],
    wiz_sn: [[15,25,107,-6]], wiz_ss: [[19,28,125,0]], wiz_sd: [[12,22,99,-54]],
    wiz_sx: [[24,72,155,0]],
    hip_sn: [[15,24,142,180]], hip_ss: [[11,31,218,171]], hip_sd: [[6,14,164,99]],
    hip_sb: [[13,24,110,180]], hip_sx: [[26,75,306,180]],
    bee_sn: [[12,23,77,180]], bee_ss: [[7,29,170,174]], bee_sd: [[6,28,161,96]],
    bee_sb: [[13,25,87,168]], bee_sx: [[18,63,95,90]],
    bot_sn: [[17,26,102,65]], bot_ss: [[9,26,217,180]], bot_sd: [[9,24,140,90]],
    bot_sb: [[5,20,82,0]], bot_sx: [[49,59,181,0]],
    pep_sn: [[13,22,127,-28]], pep_ss: [[8,27,205,178]], pep_sd: [[21,34,280,72]],
    pep_sb: [[9,14,78,28],[15,20,89,22],[21,27,110,15]], pep_sx: [[21,64,138,90]],
    bri_sn: [[19,29,105,34]], bri_ss: [[12,27,197,174]], bri_sd: [[8,25,236,90]],
    bri_sb: [[16,24,96,-14]], bri_sx: [[20,60,150,0]],
    sku_sn: [[16,26,125,0]], sku_ss: [[7,24,192,171]], sku_sd: [[6,11,147,94]],
    sku_sb: [[7,9,115,169]], sku_sx: [[19,60,248,1]],
    hon_sn: [[15,23,100,-39]], hon_ss: [[7,24,183,154]], hon_sd: [[6,21,231,105]],
    hon_sb: [[10,14,60,90]], hon_sx: [[21,37,154,180]],
    mag_sn: [[17,26,130,-44]], mag_ss: [[13,31,191,177]], mag_sd: [[7,20,185,90]],
    mag_sb: [[17,28,126,90]], mag_sx: [[19,67,165,90]]
  };

  function jet(c, actor, f) {
    if (f.st !== 'atk') return;
    const keys = streams[f.mv];
    if (!keys) return;
    for (const [from, to, length, degrees] of keys) {
      if (f.t <= from || f.t > to) continue;
      const t = f.t - from - 1;
      const width = length * Math.min(1, .65 + t * .23, (to - f.t + 1) / 3);
      if (f.mv === 'sku_sx') {
        // Feed the dark cloud from a narrow base under the stripe.
        const { x, y } = actor.butt;
        line(c, '#822395', 7, x, y, x + f.f * width * .32, y - 12);
        for (let j = 0; j < 3; j++) {
          const u = (t + j * 6) % 18 / 18;
          const size = width * (.16 + .61 * u);
          sprite(c, actor.art, 5 + Math.floor(4 * u), x + f.f * (12 + width * u), y - 53 * u, size * f.f, .86);
        }
        continue;
      }
      const angle = degrees * Math.PI / 180;
      const heading = f.f > 0 ? angle : Math.PI - angle;
      sprite(c, actor.art, [1,2,3,4,3,2][Math.floor(t / 2) % 6],
        actor.butt.x, actor.butt.y, width, .92, heading);
    }
  }

  function spellGate(c, p, art, owner) {
    const t = age(p), d = p.vx;
    const size = Math.min(1, t / 4, p.life / 5);
    if (owner?.mv === 'wiz_sb' && t < 16) {
      const high = owner.t < 12 || owner.t >= 24;
      const fromX = owner.x + d * (high ? 122 : 147);
      const fromY = owner.y - (high ? 245 : 183);
      c.save(); c.globalAlpha *= Math.min(1, (16 - t) / 7);
      line(c, '#6820ba', 8, fromX, fromY, p.x, p.y);
      line(c, '#ffd9ff', 3, fromX, fromY, p.x, p.y);
      hoop(c, fromX, fromY, 18, 18, '#be6aff', 6);
      c.restore();
    }
    const n = t < 5 ? 5 : t < 11 ? 6 : t < 18 ? 7 : 8;
    sprite(c, art, n, p.x, p.y, d * 158 * size, .97 + Math.sin(t * .45) * .028);
    if (p.t < PK.portal.fire) {
      c.save(); c.globalAlpha *= (.42 + Math.sin(t * .6) * .18) * size;
      hoop(c, p.x, p.y, 60 * size, 108 * size, '#ffd9ff', 3);
      c.restore();
    }
    if (t >= PK.portal.fire - 1) sprite(c, art, 1 + Math.min(3, t - (PK.portal.fire - 1)), p.x + d * 48, p.y + 8, d * 174 * size);
  }

  function flight(c, p, art) {
    const dir = p.vx < 0 ? -1 : 1;
    const angle = Math.atan2(p.vy, Math.abs(p.vx)) * dir;
    const size = p.k === 'drone' ? 62 : 80;
    c.save(); c.translate(p.x, p.y); c.rotate(angle); c.scale(dir, 1);
    c.beginPath(); c.moveTo(-13, -5); c.quadraticCurveTo(-49, 12, -92, Math.sin(p.t * .23) * 18);
    c.lineWidth = 6; c.strokeStyle = '#ffae22'; c.stroke();
    c.lineWidth = 2; c.strokeStyle = '#ffffbe'; c.stroke();
    sprite(c, art, 5 + cycle(p, 1), 0, 0, size);
    c.restore();
  }

  function fracture(c, p) {
    const t = age(p);
    const ground = GY - 4;
    const progress = Math.min(1, t / 14);
    const end = p.from + progress * (p.x - p.from);
    for (let i = 0; i < 9; i++) {
      const x1 = p.from + (end - p.from) * i / 9, x2 = p.from + (end - p.from) * (i + 1) / 9;
      const y = i % 2 ? 6 : -6;
      line(c, '#351028', 11, x1, ground + y, x2, ground - y);
      line(c, '#ff7428', 4, x1, ground + y, x2, ground - y);
    }
    const size = p.k === 'vent' ? 63 : 46;
    const color = t % 8 < 4 ? '#ff5a27' : '#ffec59';
    hoop(c, p.x, ground, size, 10, color, 5);
    if (!p.h || p.k === 'meteor') {
      line(c, color, 8, p.x, ground - 72, p.x, ground - 45);
      line(c, color, 9, p.x, ground - 30, p.x, ground - 29);
    }
  }
  const zap = flying(9, 115);
  const bean = flying(5, 100, 3);
  const globo = flying(5, 119);
  const burp = flying(5, 103, 4);
  const rock = flying(5, 67, 3);
  const projectiles = {
    pin: {
      slug: zap, bean, spur: flying(5, 80), stampede: flying(5, 122)
    },
    wiz: {
      spell: flying(9, 84), fork: flying(1, 86),
      hex(c, p, art) {
        c.globalAlpha *= fade(p);
        sprite(c, art, 9 + cycle(p, 4), p.x, p.y, Math.min(157, 54 + p.t * 7));
      },
      portal: spellGate,
      flush(c, p, art) {
        sprite(c, art, 9 + cycle(p), p.x, p.y, 107 * fade(p, 3));
      },
      squall(c, p, art) { streak(c, p, art, 1, '#fbff92'); }
    },
    hip: {
      belch: burp,
      bubble(c, p, art) {
        sprite(c, art, 5, p.x, p.y, (99 + Math.sin(p.t * .35) * 4) * Math.min(1, .22 + age(p) * .15), 1.05 - Math.sin(p.t * .35) * .09);
      },
      mud(c, p, art) {
        c.globalAlpha *= fade(p, 5);
        for (const side of [-1,1]) {
          sprite(c, art, 10 + Math.min(2, Math.floor(age(p) / 2)), p.x, GY - 17, side * 196, 1.16, side * -.31);
        }
        hoop(c, p.x, GY - 8, p.w * .54, 17, '#68efe0', 6);
      },
      torrent(c, p, art) { streak(c, p, art, 9, '#d3ffff'); },
      backwash(c, p, art) {
        const d = Math.sign(p.vx);
        const width = Math.min(194, age(p) * 14);
        sprite(c, art, 4, p.x - d * width * .54, p.y, d * width);
      }
    },
    bee: { stinger: zap, drone: flight, swarm: flight },
    bot: {
      buffer(c, p, art) {
        sprite(c, art, 7 + cycle(p) % 2, p.x, p.y, 104, 1.41);
      },
      skid(c, p, art) {
        c.globalAlpha *= Math.min(fade(p), p.t < 22 ? .42 : 1);
        sprite(c, art, 7 + cycle(p, 4) % 2, p.x, p.y, p.w, .42);
      },
      coolant(c, p, art) {
        c.globalAlpha *= .85 * fade(p, 15);
        const width = Math.min(p.w, 82 + age(p) * 16);
        sprite(c, art, 11, p.x, GY - 56, width);
        c.globalAlpha *= .52;
        sprite(c, art, 12, p.x, GY - 90, 182 + Math.sin(p.t * .28) * 12);
      },
      mirror(c, p, art) {
        c.globalAlpha *= fade(p);
        const n = age(p) < 3 ? 6 : 5;
        sprite(c, art, n, p.x, p.y, n === 6 ? 82 : 116);
        const y = p.y - 109 + age(p) * 6 % 212;
        line(c, '#dbffff', 4, p.x - 40, y + 10, p.x + 40, y - 10);
      },
      vacuum(c, p) {
        for (let n = 0; n < 8; n++) {
          const d = (n * 84 + 672 - p.t * 17) % 672;
          const x = p.x + p.vx * d;
          c.globalAlpha = .75 - d / 1000;
          hoop(c, x, p.y, 6 + d * .07, 19 + d * .19, n % 2 ? '#44ecff' : '#bcffff', 5);
        }
      },
      scrap(c, p, art) {
        sprite(c, art, 9 + cycle(p, 5) % 2, p.x, p.y, 214 * Math.min(1, age(p) / 9), 1, p.t * .2);
      }
    },
    pep: {
      globo, volley: flying(5, 108),
      press(c, p, art) {
        if (p.vy) globo(c, p, art);
        else {
          c.globalAlpha *= fade(p, 3);
          for (const dir of [-1,1]) sprite(c, art, 12, p.x + dir * 47, GY - 51, 128 * dir, 1.25);
        }
      },
      roar(c, p, art) {
        const height = Math.max(18, p.h);
        const n = Math.min(12, 9 + Math.floor(age(p) / 3));
        c.globalAlpha *= fade(p);
        sprite(c, art, n, p.x, GY - height * .5, p.vx * 167, height / 113);
      }
    },
    bri: {
      dough(c, p, art) {
        sprite(c, art, 7 + cycle(p, 6) % 2, p.x, p.y, 100, 1, Math.sign(p.vx) * p.t * .2);
      },
      crescent(c, p, art) {
        sprite(c, art, 5 + cycle(p, 4) % 2, p.x, p.y, 95, 1, p.t * .24);
      },
      pastry(c, p, art) {
        const flavor = Number.isInteger(p.flavor) && p.flavor >= 0 && p.flavor < 4 ? p.flavor : 0;
        sprite(c, art, 9 + flavor, p.x, p.y, 65, 1, p.t * .13);
      }
    },
    sku: {
      cloud(c, p, art) {
        c.globalAlpha *= Math.min(.84, p.t / 9, fade(p, 22));
        sprite(c, art, 4, p.x - Math.sign(p.vx) * 135, p.y + Math.sin(p.t * .13) * 6, Math.sign(p.vx) * 209);
      },
      mist(c, p, art) {
        c.globalAlpha *= fade(p, 16);
        sprite(c, art, 5 + Math.min(3, Math.floor(age(p) / 4)), p.x, p.y, 250, 1.16);
      },
      stink(c, p, art) {
        c.globalAlpha *= Math.min(.89, p.t / 8, fade(p, 18));
        sprite(c, art, 8, p.x, p.y, p.w * 1.2);
        const n = cycle(p, 5);
        sprite(c, art, 5 + n, p.x - 65, p.y + Math.sin(p.t * .17) * 23, -187);
        sprite(c, art, 8 - n, p.x + 83, p.y - Math.sin(p.t * .17) * 20, 177);
      }
    },
    hon: {
      circus(c, p, art) {
        sprite(c, art, 9 + cycle(p, 3), p.x, p.y, 71, 1, p.t * .15);
      },
      pad(c, p, art) {
        if (!p.hits) {
          const t = 12 - p.life;
          c.globalAlpha *= fade(p, 6);
          sprite(c, art, 6, p.x, GY - 8, 109, .38);
          sprite(c, art, 2 + Math.min(2, t >> 1), p.x, GY - 17, 119 + 7 * t, 1, -quarter);
          return;
        }
        const ready = p.t >= 17;
        c.globalAlpha *= fade(p, 18);
        sprite(c, art, !ready || p.t % 40 > 7 ? 5 : 6, p.x, GY - 18, 103, .93);
      },
      car(c, p, art) {
        sprite(c, art, 7 + cycle(p, 5) % 2, p.x, p.y + 2 * Math.sin(p.t), Math.sign(p.vx) * 196, .92);
      }
    },
    mag: {
      rock,
      flame(c, p, art) {
        c.globalAlpha *= fade(p, 11);
        sprite(c, art, 11 + cycle(p, 4) % 2, p.x, GY - 68, 110);
      },
      vent(c, p, art) {
        fracture(c, p);
        if (p.h) {
          const height = Math.max(p.h, 96);
          c.globalAlpha *= fade(p, 5);
          sprite(c, art, 11 + cycle(p, 3) % 2, p.x, GY - height / 2, 153, height / 171);
        }
      },
      meteor(c, p, art) {
        fracture(c, p);
        sprite(c, art, 4, p.x, p.y - 143, 145, .75, quarter);
        sprite(c, art, 5 + cycle(p), p.x, p.y, 102);
      }
    }
  };
  // Draw the flare over the costume only for a rear view. Thrust from
  // a profile pose goes behind the body, under the trailing foot and sash.
  const rearView = new Set(['pin_sn','pin_sb','pin_sx','wiz_sn','wiz_ss','wiz_sd','wiz_sx',
    'bee_sx','bot_sn','bot_sb','bot_sd','bot_sx','pep_sn','pep_sd','pep_sx',
    'bri_sn','bri_sb','bri_sx','sku_sn','sku_sx','hon_sn','mag_sn','mag_sb','mag_sx']);

  function behind(c, actor, f) {
    if (!rearView.has(f.mv)) jet(c, actor, f);
  }

  function foreground(c, actor, f) {
    if (f.st !== 'atk') return;
    if (rearView.has(f.mv)) jet(c, actor, f);
    const d = f.f, t = f.t;
    const { x, y } = actor.butt;
    if (f.mv === 'hip_sn' || f.mv === 'hip_sb' || f.mv === 'hip_sx') {
      const start = M[f.mv].ev[0].t;
      if (t > start && t < start + 9) {
        const n = 9 + Math.min(3, Math.floor((t - start) / 2));
        sprite(c, actor.art, n, actor.head.x + 26 * d, actor.head.y + 9, 89 * d, .78, f.mv === 'hip_sb' ? -.36 * d : .04 * d);
      }
    } else if (f.mv === 'sku_sd' && t > 6 && t < 32) {
      sprite(c, actor.art, 9 + Math.floor(t / 2) % 4, f.x, f.y - 108, 298 * d, 1, t * .3 * d);
    } else if (f.mv === 'bot_sx' && t > 12 && t <= 49) {
      const radius = 8 + Math.cos(t * .53) * 4;
      hoop(c, x, y, radius, radius * 1.24, '#95f9ff', 4);
      for (const side of [-1, 1]) {
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(f.x + 67 * d, f.y - 111, f.x + d * 140, f.y - 111 + side * (38 + radius));
        c.strokeStyle = '#53f3ff'; c.lineWidth = 3; c.stroke();
      }
    } else if (f.mv === 'bot_sb' && t > 5 && t < 22) {
      line(c, '#176989', 10, x, y, f.x + 85 * d, f.y - 133);
      line(c, '#91ffff', 5, x, y, f.x + 85 * d, f.y - 133);
    } else if (f.mv === 'bee_sn' && t > 12 && t < 25) {
      c.save();
      c.strokeStyle = '#fff16c'; c.lineWidth = 4;
      c.beginPath(); c.moveTo(x, y);
      c.quadraticCurveTo(x - 76 * d, y - 32, x + 24 * d, y - 43); c.stroke();
      c.restore();
    }
  }

  FF.emissions = { projectiles, behind, foreground };
})();
