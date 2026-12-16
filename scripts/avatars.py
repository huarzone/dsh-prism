""" 湖畔小像：用 paper-illustration 画布绘制动物、手绘与折纸系列，导出 192px WebP。

重画：python3 -IB scripts/avatars.py <paper-illustration 目录> <新输出目录>
"""
import math
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(sys.argv[1]).resolve() / 'scripts'))
from canvas import Canvas, curve
from elements import cloud, star, twig
from textures import finish


INK = '182e40'
MILK = 'fff4d6'
GOLD = 'ffbc53'
RED = 'c94832'
BLUE = '235978'


def shape(p, color, start, *strokes):
    """ 一条连续轮廓，每段给出可选控制点和终点。 """
    points = [start]
    for stroke in strokes:
        if len(stroke) == 2:
            points.append(stroke)
        else:
            controls = list(zip(stroke[::2], stroke[1::2]))
            points.extend(curve([points[-1], *controls], 23)[1:])
    p.polygon(points, color)


def eye(p, x, y, r=8):
    p.oval(x, y, r, r * 1.23, INK)
    p.oval(x - r * .24, y - r * .46, r * .28, r * .28, MILK)


def night(p):
    p.sky('16294a', '335981', 'e99776')
    for _ in range(65):
        x, y = p.rng.randrange(256), p.rng.randrange(175)
        p.oval(x, y, .95, .95, 'c6d8e3')
    for x, y, r in [(38, 89, 8), (94, 42, 6), (163, 31, 7), (220, 123, 5), (130, 94, 4)]:
        star(p, x, y, r, 'fff1b2')


def pine(p, x, y, size, color):
    p.line([(x, y), (x, y - size)], color, size * .045)
    for i in range(4):
        w = size * (.1 + .04 * i)
        a = y - size * (1 - .18 * i)
        p.polygon([(x, a), (x - w, a + .34 * size), (x, a + .28 * size), (x + w, a + .35 * size)], color)


def ripples(p, y, shades):
    u = p.rng.uniform
    for _ in range(72):
        x, a = u(-12, 248), u(y, 253)
        p.oval(x, a, u(2, 17), u(.5, 1.9), p.rng.choice(shades))


def gulls(p, x, y, color):
    for dx, dy, w in [(0, 0, 13), (-17, 14, 8)]:
        for sign in (-1, 1):
            a, b = x + dx, y + dy
            twig(p, [(a, b), (a + sign * w * .45, b - w * .58), (a + sign * w, b - w * .4)], 3, color)


def sailor(p):
    p.sky('5aa9af', 'b7e0cd', 'ffe0a1')
    cloud(p, 12, 96, 106, MILK)
    cloud(p, 162, 130, 113, MILK)
    p.rect(0, 174, 256, 90, '438995')
    ripples(p, 176, [MILK, '9fdbcf', '227889'])
    p.oval(128, 247, 79, 68, BLUE)
    for y in (226, 244):
        p.line([(60, y), (196, y)], MILK, 7)
    shape(p, RED, (69, 190), (184, 186), (138, 216), (153, 246), (125, 235), (111, 248), (116, 216))
    # 耳尖稍向外，帽子斜扣在一侧，缩小时保留两耳间的空隙。
    shape(p, 'ee903c', (43, 113), (40, 42, 53, 44), (96, 73), (154, 72), (195, 48, 204, 51),
          (212, 57, 210, 112), (243, 179, 191, 205, 127, 204), (55, 207, 14, 176, 43, 113))
    p.polygon([(52, 94), (54, 59), (80, 79)], 'be5140')
    p.polygon([(183, 79), (199, 63), (202, 94)], 'be5140')
    shape(p, MILK, (34, 143), (78, 162, 98, 134, 119, 113), (126, 106, 135, 109, 142, 119),
          (162, 146, 187, 156, 219, 141), (221, 184, 179, 205, 127, 204), (77, 205, 34, 188, 34, 143))
    for x in (91, 123, 155):
        twig(p, [(x, 69), (x - 2, 89), (x + 3, 103 if x == 123 else 95)], 13, 'bd5929')
    for side in (-1, 1):
        eye(p, 127 + side * 39, 126, 9)
        p.oval(127 + side * 58, 152, 13, 6, 'f8a27a')
        for i in range(2):
            p.line([(127 + side * 63, 146 + i * 13), (127 + side * 103, 134 + i * 23)], INK, 2.2)
        p.line(curve([(127, 147), (127 + side * 5, 164), (127 + side * 19, 153)]), INK, 3.6)
    shape(p, INK, (117, 140), (115, 134, 139, 134, 137, 140), (127, 151, 117, 140))
    p.oval(129, 55, 46, 22, MILK, -.13)
    p.oval(126, 33, 10, 7, RED)
    shape(p, INK, (83, 62), (128, 48, 173, 53), (169, 71), (134, 69, 91, 79))
    p.oval(127, 64, 5, 5, GOLD)


def fox(p):
    p.sky('25485b', '53877f', 'cfe3cf')
    for x in range(0, 276, 18):
        pine(p, x, 209, p.rng.randint(58, 143), '275455')
    for _ in range(60):
        p.oval(p.rng.randrange(256), p.rng.randrange(209), 1.6, 1.6, MILK)
    p.oval(124, 256, 74, 102, 'c9652d')
    p.oval(126, 263, 42, 74, MILK)
    shape(p, 'e76a2c', (127, 63), (152, 61, 165, 69), (206, 28, 216, 30), (219, 56, 205, 117),
          (218, 135, 237, 145), (191, 161, 146, 193, 126, 198), (98, 184, 61, 163, 18, 146),
          (41, 127), (31, 59, 40, 32), (62, 35, 94, 69), (109, 62, 127, 63))
    for side in (-1, 1):
        def point(a, b):
            return 127 + side * a, b
        p.polygon([point(72, 101), point(79, 49), point(47, 77)], '673f3c')
        p.polygon([point(65, 89), point(74, 66), point(58, 86)], 'ffa875')
        p.polygon([point(0, 193), point(107, 147), point(80, 141), point(87, 134),
                   point(54, 136), point(60, 129), point(30, 137), point(0, 170)], MILK)
        p.line(curve([point(27, 120), point(44, 130), point(56, 113)]), INK, 5)
        p.oval(*point(32, 101), 8, 4, 'ffd486', side * .25)
    p.oval(127, 165, 13, 9, INK)
    shape(p, '317d80', (133, 193), (175, 169, 215, 205, 258, 173), (260, 208), (200, 236, 155, 194, 141, 216))
    shape(p, '195363', (62, 175), (122, 202, 185, 172), (203, 183, 189, 207), (125, 234, 57, 205), (50, 185, 62, 175))
    for y in (188, 200):
        p.line(curve([(61, y), (130, y + 29), (191, y - 2)]), '79c7b2', 5)


def whale(p):
    p.sky('f49176', 'ffce8b', 'fce5b4')
    p.oval(104, 87, 50, 50, MILK)
    gulls(p, 161, 58, INK)
    for y, color in [(166, '69afbb'), (188, '317995'), (218, BLUE)]:
        shape(p, color, (0, y), (87, y - 50, 139, y + 41, 256, y - 14), (256, 256), (0, 256))
    ripples(p, 202, ['71aaba', '1d5273'])
    shape(p, '184d70', (24, 155), (22, 72, 105, 67, 151, 123), (182, 155, 194, 124, 198, 111),
          (166, 112, 163, 90, 162, 76), (192, 83, 199, 93, 202, 102), (202, 78, 220, 67, 234, 62),
          (232, 98, 225, 108, 210, 112), (189, 228, 29, 221, 24, 155))
    shape(p, 'b8e5de', (26, 157), (75, 189, 123, 177, 171, 162), (114, 222, 35, 205, 26, 157))
    shape(p, BLUE, (97, 163), (135, 162, 141, 189, 148, 207), (121, 203, 101, 191, 97, 163))
    p.oval(65, 143, 7, 7, INK)
    p.oval(63, 141, 2, 2, MILK)
    p.line(curve([(35, 133), (49, 95), (84, 100)]), '4e8e9d', 5)
    for x, y in [(74, 50), (55, 68), (100, 58)]:
        twig(p, [(81, 91), (x, y - 13), (x - 5, y)], 5, '539daf')
        p.oval(x - 6, y, 4, 5, '539daf')


def penguin(p):
    p.sky('94bfda', 'bfdae4', 'f2e6d3')
    shape(p, 'fef5df', (0, 169), (32, 125), (95, 152), (215, 111), (256, 140), (256, 256), (0, 256))
    for _ in range(65):
        p.oval(p.rng.randrange(256), p.rng.randrange(167), 2.4, 2.4, MILK)
    p.oval(128, 173, 81, 103, INK)
    p.oval(128, 199, 64, 78, MILK)
    for x in (101, 155):
        p.oval(x, 138, 34, 45, MILK)
        eye(p, x, 134)
        p.oval(128 + (x-128)*1.7, 154, 9, 5, 'faab91')
    p.polygon([(108, 149), (127, 138), (148, 149), (128, 164)], 'f39428')
    p.arc(128, 87, 71, 54, RED, 180, 360, -1)
    for x in range(77, 192, 18):
        p.line(curve([(126, 35), (x, 43), (x, 89)]), 'f88551', 5)
    p.oval(126, 29, 17, 16, MILK)
    p.oval(128, 89, 81, 19, 'ee5e3c', -.06)
    p.line(curve([(53, 94), (128, 77), (205, 84)]), 'ffae64', 5)
    p.line(curve([(61, 176), (127, 203), (195, 176)]), RED, 26)
    p.line(curve([(161, 193), (169, 230), (216, 223)]), RED, 23)
    for x in (82, 105, 128, 151, 174):
        y = 189 - ((x - 128) / 20)**2
        p.line([(x-3, y-10), (x+3, y+10)], GOLD, 5)


def lighthouse(p):
    night(p)
    p.oval(178, 77, 32, 32, 'f8cf82')
    shape(p, '32526b', (0, 132), (50, 77, 85, 147, 155, 134), (215, 107, 240, 140, 256, 136), (256, 195), (0, 195))
    p.rect(0, 155, 256, 101, '266079')
    ripples(p, 158, ['4b8493', 'add0bf', '234660'])
    shape(p, '173449', (0, 206), (69, 176), (134, 164), (205, 199), (256, 203), (256, 256), (0, 256))
    p.polygon([(111, 77), (139, 77), (157, 182), (90, 182)], MILK)
    p.polygon([(130, 77), (140, 77), (157, 182), (137, 182)], '91afbc')
    for y, w in [(97, 20), (139, 27)]:
        p.polygon([(124-w, y), (124+w, y), (128+w, y+20), (120-w, y+20)], RED)
        p.rect(117, y+5, 9, 12, INK)
    p.rect(101, 76, 49, 9, INK)
    p.rect(109, 55, 32, 22, INK)
    p.polygon([(99, 56), (125, 32), (150, 56)], RED)
    p.polygon([(115, 61), (0, 71), (0, 110), (116, 71)], 'cfb98d')
    p.glow(125, 66, 48, GOLD, .9)
    p.rect(114, 60, 22, 13, 'fff8c8')
    for x, h in [(51, 68), (76, 50), (179, 51), (198, 81)]:
        pine(p, x, 200, h, INK)
    for i in range(10):
        p.oval(p.rng.randrange(98, 144), 187+i*5, 13-i, 1.5, 'efb064')


def sail(p):
    p.sky('8bc2ce', 'ffe6b4', 'ffca87')
    p.oval(169, 85, 40, 40, 'f4964b')
    gulls(p, 72, 71, BLUE)
    shape(p, '7fa8a4', (0, 137), (84, 86, 143, 181, 256, 105), (256, 190), (0, 190))
    p.rect(0, 150, 256, 106, '4797a5')
    ripples(p, 151, [MILK, '83c9c7', BLUE])
    p.line([(125, 42), (124, 187)], INK, 4)
    p.polygon([(124, 40), (124, 56), (88, 48)], RED)
    shape(p, RED, (118, 58), (101, 115, 61, 139, 46, 166), (118, 176))
    shape(p, 'ec7541', (118, 58), (84, 123, 64, 151, 46, 166), (77, 160, 105, 129, 118, 58))
    shape(p, MILK, (133, 54), (146, 76, 179, 118, 198, 166), (134, 175), (143, 125, 133, 54))
    p.polygon([(143, 105), (175, 164), (198, 166)], 'ebc591')
    shape(p, INK, (43, 176), (120, 193, 211, 171), (180, 201), (69, 201))
    p.line([(87, 211), (176, 208)], MILK, 4)
    p.line([(108, 225), (152, 223)], 'fbb469', 3)


def balloon(p):
    p.sky('679db7', 'e9dbb1', 'f29864')
    for x, y, w in [(-25, 115, 86), (171, 82, 97), (195, 162, 72), (12, 199, 120)]:
        cloud(p, x, y, w, MILK)
    for x in (108, 148):
        p.line([(x, 156), (118 if x < 128 else 138, 197)], INK, 3)
    # 同一条经线也是相邻气囊的接缝，底部一起收拢到吊篮上方。
    seams = [curve([(128, 33), (128+a, 33), (128+a, 118), (128+a*.27, 152), (128+a*.22, 171)])
             for a in [-100, -67, -24, 24, 67, 100]]
    for left, right, color in zip(seams, seams[1:], ['a43d2d', 'ffd16a', 'df5133', MILK, 'ae392b']):
        p.polygon([*left, *right[::-1]], color)
    p.rect(106, 169, 44, 9, INK)
    p.polygon([(109, 191), (147, 191), (143, 214), (114, 214)], '914635')
    p.rect(108, 190, 40, 6, INK)
    cloud(p, 159, 241, 124, 'e8f0dd')


def observatory(p):
    night(p)
    p.oval(75, 72, 34, 34, 'ffe9a3')
    shape(p, '476585', (0, 124), (96, 78, 142, 187, 256, 82), (256, 250), (0, 250))
    p.oval(130, 229, 173, 59, '18374d')
    p.rect(80, 132, 94, 67, '8e9cb7')
    p.oval(127, 131, 49, 46, 'e0dbc9')
    p.arc(127, 131, 24, 46, '7691a0', 180, 360, 5)
    p.polygon([(129, 95), (183, 48), (198, 67), (138, 113)], INK)
    p.line([(179, 46), (201, 69)], 'f5c368', 7)
    p.rect(77, 130, 101, 11, INK)
    for x in range(90, 169, 20):
        p.rect(x, 154, 10, 19, INK)
        p.rect(x+2, 155, 7, 15, 'ffca60')
    for x, y, h in [(24, 211, 82), (47, 210, 115), (71, 212, 78), (186, 213, 103), (214, 211, 135)]:
        pine(p, x, y, h, INK)
    p.oval(120, 254, 166, 65, INK)


def bear(p):
    p.sky('e2b97f', 'ffeebf', 'd0a972')
    fur = '8b513c'
    for x in (67, 189):
        p.oval(x, 65, 35, 35, fur)
        p.oval(x, 65, 20, 21, '633937')
    p.oval(128, 247, 86, 61, INK)
    p.oval(128, 131, 94, 82, fur)
    p.oval(128, 157, 42, 37, 'f4cb89')
    for x in (89, 167):
        eye(p, x, 124)
        p.arc(x, 127, 33, 30, 'ffdc81', w=5)
    p.line([(122, 124), (134, 124)], 'ffdc81', 5)
    p.oval(128, 145, 16, 11, INK)
    p.line([(128, 151), (128, 165)], INK, 3)
    p.arc(128, 158, 14, 8, INK, 18, 162, 3)
    for side in [-1, 1]:
        p.polygon([(128, 222), (128+side*42, 199), (128+side*38, 242)], RED)
    p.oval(128, 220, 11, 12, 'df6740')


def rabbit(p):
    p.sky('a78bb3', 'f2b7aa', 'ffc982')
    for x, a in [(83, -.25), (170, .23)]:
        p.oval(x, 87, 26, 71, MILK, a)
        p.oval(x, 85, 12, 54, 'eb9d91', a)
    p.oval(129, 248, 67, 60, '48998a')
    p.oval(128, 155, 86, 65, MILK)
    for side in (-1, 1):
        eye(p, 128+side*38, 149)
        p.oval(128+side*57, 168, 13, 8, 'f6b2a0')
        p.line([(128, 168), (128+side*8, 175)], INK, 3)
    p.polygon([(119, 160), (137, 160), (128, 170)], 'ad6159')
    blossom(p, 177, 94, 23, RED)


def owl(p):
    night(p)
    p.oval(160, 68, 34, 34, MILK)
    p.oval(126, 207, 77, 98, '936049')
    p.oval(127, 224, 52, 54, 'e3ae66')
    for x, y in [(128, 210), (105, 222), (150, 222), (128, 235)]:
        p.line([(x-7, y), (x, y+6), (x+7, y)], 'a0613e', 4)
    p.polygon([(37, 59), (127, 90), (216, 59), (201, 143), (127, 183), (50, 143)], '6c473f')
    p.oval(127, 136, 93, 64, '71483d')
    for x in (88, 166):
        p.oval(x, 131, 44, 46, 'f9deb0')
        p.oval(x, 129, 28, 30, GOLD)
        eye(p, x, 130, 20)
    p.polygon([(112, 154), (142, 154), (127, 177)], 'ec883e')


def puffin(p):
    p.sky('44889a', '98d4c8', 'fff3c4')
    cloud(p, 142, 68, 115, MILK)
    gulls(p, 190, 95, BLUE)
    shape(p, INK, (25, 260), (49, 200, 25, 133, 46, 94), (80, 12, 172, 48, 182, 109),
          (160, 156, 169, 199, 222, 260))
    shape(p, MILK, (71, 135), (51, 75, 153, 42, 166, 122), (155, 168, 170, 219, 214, 260),
          (100, 260), (135, 165, 90, 190, 71, 135))
    p.oval(122, 116, 17, 19, 'eb9150')
    eye(p, 122, 115, 10)
    shape(p, 'dd5435', (153, 147), (160, 98), (218, 108, 230, 155), (182, 160, 153, 147))
    shape(p, GOLD, (150, 150), (154, 96), (187, 105), (163, 137, 178, 154))
    p.line([(166, 139), (222, 150)], '933c2b', 3)
    p.oval(89, 221, 39, 70, BLUE, -.55)


def blossom(p, x, y, size, color):
    for i in range(7):
        a = i * math.tau / 7
        p.oval(x+math.cos(a)*size*.58, y+math.sin(a)*size*.58, size*.51, size*.28, color, a)
    p.oval(x, y, size*.32, size*.32, GOLD)


def meadow(p):
    p.sky('709fac', 'c4ded9', 'fce6b1')
    p.oval(170, 74, 37, 37, MILK)
    gulls(p, 67, 67, BLUE)
    for h, color in [(165, '759679'), (199, '366b58'), (232, '214353')]:
        shape(p, color, (0, h), (60, h-80, 188, h+28, 256, h-41), (256, 256), (0, 256))
    for x, y, radius, color in [(175, 167, 37, MILK), (73, 192, 27, 'eca342'), (112, 119, 56, 'e15f3d')]:
        p.line(curve([(122, 245), (x+8, 188), (x, y)]), '254f42', 6)
        blossom(p, x, y, radius, color)
        p.oval(x, y, radius*.18, radius*.18, '783d30')


def cabin(p):
    p.sky('6385ae', 'e5aaa5', 'ffcf98')
    p.oval(156, 80, 36, 36, MILK)
    shape(p, '56668a', (0, 122), (66, 58), (125, 122), (207, 70), (256, 120), (256, 204), (0, 204))
    for x in range(12, 254, 16):
        pine(p, x, 175, p.rng.uniform(30, 86), BLUE)
    p.rect(75, 132, 110, 70, '994a39')
    p.rect(166, 85, 13, 46, INK)
    p.polygon([(51, 142), (99, 83), (162, 83), (205, 141)], INK)
    p.polygon([(69, 143), (101, 97), (132, 144)], '994a39')
    p.line([(53, 144), (99, 83), (162, 83), (205, 141)], MILK, 9)
    for x in (92, 135, 162):
        p.rect(x, 155, 15, 23, GOLD)
        p.line([(x, 166), (x+15, 166)], RED, 2)
    for x, h in [(30, 98), (60, 80), (208, 89), (232, 115)]:
        pine(p, x, 209, h, INK)
    shape(p, 'd9e9e6', (0, 194), (94, 167, 129, 222, 256, 174), (256, 256), (0, 256))
    twig(p, [(173, 83), (205, 54), (165, 37), (211, 9)], 7, 'ffdcbe')


def summit(p):
    p.sky('ec8466', 'fed490', 'fff0c8')
    p.oval(147, 89, 56, 56, MILK)
    p.polygon([(0, 149), (54, 93), (123, 156), (192, 117), (256, 156), (256, 256), (0, 256)], 'ad7771')
    p.polygon([(14, 180), (115, 61), (220, 190)], BLUE)
    p.polygon([(115, 61), (112, 171), (220, 190)], '3b7890')
    p.polygon([(62, 123), (115, 61), (161, 117), (137, 107), (127, 119), (116, 94), (94, 125), (94, 109)], MILK)
    p.rect(0, 176, 256, 80, '6fb2ae')
    ripples(p, 177, ['9cdad0', '4d9897', 'ffdc91'])
    for side in [-1, 1]:
        for i in range(7):
            pine(p, 128+side*(65+i*10), 222, 40+i*11, INK)
    gulls(p, 74, 54, INK)


def coffee(p):
    p.sky('407674', '74a196', 'd3c197')
    p.rect(0, 169, 256, 90, 'af6746')
    p.oval(130, 200, 94, 22, '783f37')
    p.oval(120, 189, 86, 21, 'f9c07c')
    p.arc(182, 134, 32, 28, MILK, -90, 95, 12)
    shape(p, MILK, (47, 106), (55, 212, 173, 218, 186, 106))
    p.oval(116, 106, 70, 22, 'f4d599')
    p.oval(116, 107, 61, 15, '744235')
    p.arc(116, 110, 55, 47, RED, 29, 151, 7)
    for x in [88, 117, 143]:
        twig(p, [(x, 94), (x+22, 64), (x-21, 63), (x+9, 24)], 7, MILK)
    star(p, 185, 72, 12, GOLD)


def facets(p, bg, faces):
    """ 共享折线端点，受光纸面和背光纸面用不同明度，保留压痕。 """
    p.sky(*bg)
    for color, *polygon in faces:
        p.polygon(polygon, color)
        p.line(polygon[:2], p.blend(color, MILK, .29), 1.25)


def crane(p):
    facets(p, ('93d0cd', 'f2e7ba'), [
        ('ba5042', (125, 148), (114, 46), (160, 117)),
        ('8b3c42', (124, 151), (220, 89), (159, 164)),
        ('d75c42', (79, 167), (199, 165), (126, 132)),
        ('a73332', (81, 163), (52, 102), (91, 112), (114, 151)),
        ('ef8645', (52, 102), (23, 132), (74, 116)),
        ('feaf60', (97, 155), (66, 52), (158, 130)),
        ('ed6b3a', (66, 52), (145, 140), (98, 155)),
        ('a93f3b', (98, 155), (166, 135), (144, 178)),
        ('df563b', (81, 164), (145, 178), (115, 209)),
    ])


def ribbon(p):
    facets(p, ('ffe6b1', 'f0b98f'), [
        ('22527a', (33, 84), (158, 32), (136, 93), (53, 152)),
        ('52969e', (33, 84), (95, 158), (53, 152)),
        ('439092', (136, 93), (158, 32), (223, 174), (167, 167)),
        ('1c3858', (223, 174), (154, 217), (72, 192), (95, 158)),
        ('347087', (95, 158), (223, 174), (119, 183), (72, 192)),
    ])


def pinwheel(p):
    p.sky('17465e', '143447')
    for a, light, dark in [(0, 'f4ad44', 'ae552d'), (90, 'ed704c', 'ac3841'), (180, '6ecabe', '247284'), (270, MILK, 'bc9384')]:
        face = math.radians(a)
        def q(x, y):
            return 128+x*math.cos(face)-y*math.sin(face), 128+y*math.cos(face)+x*math.sin(face)
        p.polygon([q(0, 0), q(-12, -66), q(66, -93)], light)
        p.polygon([q(0, 0), q(66, -93), q(50, -32)], dark)
    p.oval(128, 128, 9, 9, GOLD)


def shard(p):
    facets(p, ('283258', '677a99'), [
        ('86d2bb', (56, 86), (144, 22), (123, 113)),
        ('b3efd4', (144, 22), (197, 90), (123, 113)),
        ('80acce', (197, 90), (185, 166), (123, 113)),
        ('4e75ab', (185, 166), (116, 231), (123, 113)),
        ('34648d', (116, 231), (62, 166), (123, 113)),
        ('369891', (56, 86), (123, 113), (62, 166)),
        ('ffca86', (56, 86), (62, 166), (34, 129)),
    ])
    star(p, 176, 64, 16, MILK)


def pleat(p):
    facets(p, ('f2bf87', 'f7e7bf'), [
        ('662e4b', (-4, 138), (77, 52), (117, 260), (-4, 260)),
        ('ca493c', (77, 52), (132, 171), (117, 260)),
        ('e46d45', (77, 52), (159, 104), (132, 171)),
        ('793552', (117, 260), (159, 104), (204, 260)),
        ('a23b47', (159, 104), (220, 44), (204, 260)),
        ('f0995e', (220, 44), (260, 133), (260, 260), (204, 260)),
    ])


def wave(p):
    facets(p, ('f9e5b5', 'e2ca9a'), [
        ('74bdad', (-4, 168), (171, 31), (114, 260), (-4, 260)),
        ('33858a', (171, 31), (114, 260), (205, 99)),
        ('d5ecce', (171, 31), (233, 80), (205, 99)),
        ('245e7c', (-4, 185), (143, 112), (115, 260), (-4, 260)),
        ('2c9095', (143, 112), (214, 151), (115, 260)),
        ('183d63', (260, 111), (260, 260), (-4, 260), (-4, 207)),
    ])
    p.oval(72, 63, 23, 23, 'e67240')


def moth(p):
    p.sky('ece0ca', 'ccb99e')
    for side in (-1, 1):
        def q(a, b):
            return 128+a*side, b
        p.polygon([q(0, 128), q(95, 59), q(81, 134), q(29, 157)], '6a4c85')
        p.polygon([q(95, 59), q(0, 128), q(83, 101)], 'ad83b4')
        p.polygon([q(0, 128), q(72, 135), q(34, 212)], 'd26360')
        p.polygon([q(0, 128), q(56, 160), q(34, 212)], '883f63')
        p.polygon([q(0, 128), q(81, 83), q(44, 130)], 'e89f65')
        p.line([q(0, 124), q(22, 79)], INK, 3)
    p.polygon([(128, 101), (138, 144), (128, 184), (118, 144)], INK)


def eclipse(p):
    p.sky('152943', '386076')
    p.oval(128, 128, 88, 88, 'ffcc68')
    p.polygon([(40, 126), (147, 46), (120, 216)], 'ea8353')
    p.polygon([(40, 126), (120, 216), (112, 150)], 'c55242')
    p.polygon([(147, 46), (216, 130), (120, 216)], 'f8a846')
    p.polygon([(147, 46), (182, 132), (120, 216)], 'ffe49a')
    p.line([(37, 194), (222, 59)], MILK, 3)
    star(p, 199, 76, 17, MILK)


if __name__ == '__main__':
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=False)
    scenes = [sailor, fox, whale, penguin, lighthouse, sail, balloon, observatory,
              bear, rabbit, owl, puffin, meadow, cabin, summit, coffee,
              crane, ribbon, pinwheel, shard, pleat, wave, moth, eclipse]
    for i, paint in enumerate(scenes):
        canvas = Canvas(256, 256, seed=725+i, night=paint in (lighthouse, observatory, owl))
        paint(canvas)
        image = finish(canvas, grain=1.05, wobble=.85, texture_seed=48+i)
        with (out / f'{paint.__name__}.webp').open('xb') as file:
            image.resize((192, 192), Image.Resampling.LANCZOS).save(file, 'WEBP', quality=78, method=6)
