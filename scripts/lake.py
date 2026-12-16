""" 湖畔观测手记：用本地 paper-illustration 画布生成同构日夜页头。只在重画时使用。 """
import math
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[1]).resolve() / 'scripts'))
from canvas import curve, transform
from elements import hills, star, twig
from render import render_scene


INK = '244653/101f35'
PAPER = 'fff9de/fce5b0'
RED = 'b44832/aa503e'


def pine(p, x, y, height, color):
    u = p.rng.uniform
    q = transform(x, y, height, u(-.12, .09))
    p.polygon([q(-.018, 0), q(0, -1), q(.022, 0)], color)
    for i in range(11):
        t = i / 13
        for direction in (-1, 1):
            w = direction * (.038 + t * .18) * u(.62, 1.13)
            branch = [q(0, t - 1), q(w * .65, t - .87), q(w, t - .82)]
            branch.extend(q(w * a, t + u(-.88, -.79)) for a in (.8, .7, .5, .3, 0))
            p.polygon(branch, color)


def beacon(p):
    # 偏左受光，圆塔背光面延续到灯室和看守人小屋。
    p.polygon([(1115, 95), (1152, 95), (1167, 216), (1100, 216)], PAPER)
    p.polygon([(1142, 95), (1153, 96), (1167, 216), (1148, 216)], '98a9a4/405570')
    for y, r in [(116, 21), (160, 26)]:
        p.polygon([(1134-r, y), (1134+r, y), (1136+r, y+19), (1132-r, y+19)], RED)
        p.polygon([(1143, y), (1134+r, y), (1136+r, y+19), (1145, y+19)], '863a30/552f3a')
        p.rect(1125, y+4, 6, 10, INK)
    p.rect(1106, 92, 56, 7, INK)
    p.rect(1117, 65, 34, 28, INK)
    p.rect(1120, 68, 28, 19, 'f3bd70/ffdc86')
    for x in (1127, 1140):
        p.line([(x, 68), (x, 88)], INK, 2)
    p.polygon([(1109, 66), (1133, 46), (1157, 66)], RED)
    p.polygon([(1133, 46), (1157, 66), (1140, 65)], '82352e/653840')
    p.line([(1133, 50), (1133, 31)], INK, 2)
    p.polygon([(1132, 32), (1104, 36), (1132, 41)], RED)
    p.line([(1106, 84), (1162, 84)], INK, 1.6)
    for x in range(1106, 1163, 7):
        p.line([(x, 84), (x, 93)], INK, 1.4)
    if p.night:
        p.glow(1134, 78, 69, 'ffc462', .9)
        p.oval(1134, 78, 6, 6, 'fffad6')
    p.polygon([(1155, 174), (1193, 149), (1235, 176), (1236, 214), (1155, 214)], 'eed8a2/586678')
    p.polygon([(1142, 177), (1182, 145), (1216, 145), (1247, 177)], RED)
    p.polygon([(1190, 177), (1212, 149), (1239, 177), (1239, 210), (1190, 210)], PAPER)
    for x in [1160, 1176, 1207, 1221]:
        p.rect(x, 183, 7, 11, '324555/ffe091')


def sail(p, x, y, size):
    q = transform(x, y, size, -.045)
    p.line([q(-4, 0), q(-4, -103)], INK, 2.5 * size)
    p.polygon([q(-6, -94), *curve([q(-10, -83), q(-32, -50), q(-47, -23)]), q(-8, -15)], 'db6840/ed9654')
    p.polygon([q(1, -98), *curve([q(1, -94), q(22, -57), q(47, -17)]), q(0, -13)], PAPER)
    p.polygon([q(3, -88), q(26, -28), q(47, -17)], 'e3c896/d49b68')
    p.polygon([q(-4, -103), q(-31, -97), q(-4, -95)], RED)
    p.polygon([q(-58, -12), q(-12, -7), q(53, -11), q(39, 1), q(-37, 1)], INK)
    p.line([q(-40, -6), q(34, -4)], 'bd8160/d58c54', size * 2)
    for j in range(15):
        a, b = p.rng.uniform(-38, 8), j * 3 + 5
        p.line([q(a, b), q(a + p.rng.uniform(4, 36), b)], p.rng.choice([PAPER, 'c5815b/bd824a', '508593/315168']), size * 1.7)


def lake(p):
    u = p.rng.uniform
    p.sky('bbd6da/152f51', 'ffebbf/62718f', 'f8e3bd/516784')
    p.glow(920, 93, 188, 'fff6d1/8bb9e3', .68)
    p.oval(920, 93, 39, 39, 'f19a57/fff1c0')
    if p.night:
        stars = random.Random(48)
        for i in range(82):
            star(p, stars.uniform(270, 1400), stars.uniform(0, 123), 5 if i % 11 == 0 else 1.8, 'e5e3c2')
    for x, y, w in [(335, 54, 245), (600, 80, 195), (877, 111, 195), (1230, 54, 280)]:
        for i in range(6):
            p.oval(x + u(0, w * .6), y + u(-3, 5), w * u(.16, .43), u(.5, 3.4), 'fff1d6/506784')
    hills(p, 144, 60, 'b4c6c0/405477', 2.35)
    hills(p, 171, 50, '82a9ab/2b4665', 1.94)
    hills(p, 191, 30, '52818b/1b3657', .73)
    for x, y, scale in [(536, 61, 1), (477, 90, .6), (588, 44, .7), (512, 104, .42)]:
        q = transform(x, y, scale, -.21)
        for side in [-1, 1]:
            twig(p, [q(0, 3), q(9*side, -8), q(22*side, -7)], 3 * scale, '375868/dfd6be')
    for y in range(211, p.height):
        p.rect(0, y, p.width, 1, p.blend('bde0da/3d6b87', '649ba9/193651', (y-211)/119))
    for _ in range(210):
        x, y = u(120, 1440), u(212, 335)
        p.line([(x, y), (x + u(5, 98), y + u(-1.4, 1.4))], p.rng.choice(['e2edda/6390a7', '6597a2/1c4062', 'abd3cf/47758a']), u(.4, 2.7))
    for _ in range(39):
        x, y = 920 + u(-65, 48), u(213, 328)
        p.line([(x, y), (x + u(6, 45), y)], 'fff2bc/e9d5a7', u(.7, 3))
    sail(p, 500, 231, .39)
    sail(p, 750, 267, 1.09)
    for x in range(1175, 1445, 10):
        pine(p, x, 218, u(23, 108), '42716c/142c46')
    beacon(p)
    for x, h in [(1060, 82), (1085, 73), (1265, 143), (1304, 188), (1353, 114), (1385, 200)]:
        pine(p, x, 232, h, '254f4d/101e35')
    p.polygon([(976, 247), (1051, 205), (1126, 196), (1234, 208), (1440, 153), (1440, 278), (1132, 253)], '4e7770/142c40')
    for x in range(985, 1435, 13):
        y = 238 - 25 * math.sin((x-985)/94) + u(-6, 7)
        r = u(10, 30)
        p.polygon([(x-r, y+10), (x, y-r*.5), (x+r*.8, y-6), (x+r, y+11)], p.rng.choice(['284e57/122137', '577674/1d3548', '9c9a72/32475a']))
    for _ in range(74):
        x, y = u(1025, 1440), u(250, 293)
        p.line([(x, y), (x + u(7, 45), y)], '436f73/142b45', u(1, 4))
    for _ in range(15):
        x, y = u(1104, 1143), u(254, 298)
        p.line([(x, y), (x + u(7, 28), y)], 'e5c5a0/ffbc62', u(.8, 2))
    for _ in range(49):
        x = u(1235, 1440)
        twig(p, [(x, 343), (x-6, 277), (x-u(-27, 65), u(210, 310))], u(2, 6), p.rng.choice([INK, 'a39358/393c4b', '406354/172737']))


if __name__ == '__main__':
    render_scene(lake, sys.argv[2], name='lake', size=(1440, 330), seed=721, grain=.86, wobble=1.3)
