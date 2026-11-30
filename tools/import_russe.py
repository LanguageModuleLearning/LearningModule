"""Importe le cours de russe dans ressources_langues/russe.

Usage :
    python tools/import_russe.py [--source CHEMIN_DU_COURS]

Par défaut, le cours est cherché dans le dossier « Russe » voisin de ce dépôt
(…/Documents/Russe). Le cours d'origine est seulement LU : rien n'y est modifié.

Ce que fait le script :
  1. lit les chapitres HTML (src/chapitres) ;
  2. écrit une leçon par chapitre dans ressources_langues/russe/lecons/ (liens réécrits,
     exercices reliés à leur correction, réponses attendues attachées aux cases) ;
  3. copie les audio, les paquets Anki et les PDF ;
  4. écrit ressources_langues/russe/course.json (réglages de la langue, leçons, fichiers hors ligne, version) ;
  5. met à jour ressources_langues/index.json (liste des langues disponibles).
"""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

from bs4 import BeautifulSoup

REPO = Path(__file__).resolve().parent.parent          # .../LearningModule
RESOURCES = REPO / "ressources_langues"
OUT = RESOURCES / "russe"
DEFAULT_SOURCE = REPO.parent / "Russe"
CHAPTERS = ["J0_mode_emploi", "J1", "J2", "J3", "J4", "J5", "J6", "J7"]

# Réglages propres à la langue, lus par l'application (src/js/app.js).
LANGUAGE = {
    "id": "russe",
    "name": "Russe",
    "title": "Le russe pas à pas",
    "native": "Ру́сский язы́к шаг за ша́гом",
    "tagline": "7 mini-chapitres · 1 heure par jour maximum",
    "logo": "Я",
    "speech": {
        "lang": "ru-RU",
        "rate": 0.85,
        "preferred_voices": ["Milena", "Katya", "Yuri"],
        "missing_voice_help": "Aucune voix russe installée. Sur iPad : Réglages › Accessibilité › Contenu énoncé › Voix › Русский.",
    },
    # Lettres considérées comme identiques lors de la correction (les Russes écrivent souvent е pour ё).
    "equivalents": [["ё", "е"]],
    "style": "style.css",
    "script_font": {
        "family": "Marck Script",
        "css": "https://fonts.googleapis.com/css2?family=Marck+Script&display=swap",
    },
    "week": {"id": "S1", "title": "Semaine 1 — Premiers pas", "ru": "Пе́рвая неде́ля"},
    # Séries supplémentaires pour le cahier d'écriture (en plus du vocabulaire de chaque leçon).
    "writing_sets": [{
        "id": "ABC", "label": "Alphabet", "speak": False,
        "items": [{"ru": ru, "fr": fr, "ph": "", "emo": "🔤"} for ru, fr in [
            ("Аа Бб Вв Гг", "alphabet (1)"), ("Дд Ее Ёё Жж", "alphabet (2)"), ("Зз Ии Йй Кк", "alphabet (3)"),
            ("Лл Мм Нн Оо", "alphabet (4)"), ("Пп Рр Сс Тт", "alphabet (5)"), ("Уу Фф Хх Цц", "alphabet (6)"),
            ("Чч Шш Щщ ъ", "alphabet (7)"), ("ы ь Ээ Юю Яя", "alphabet (8)")]],
    }],
}


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


# ---------------------------------------------------------------- réponses attendues
def clean_answer(el):
    el = BeautifulSoup(str(el), "html.parser")
    for w in el.select(".why"):
        w.decompose()
    for br in el.find_all("br"):
        br.replace_with(" ")
    t = norm(el.get_text())          # sans séparateur : « ры́б<b>у</b> » doit donner « ры́бу »
    t = re.sub(r"\s*\([^)]*\)", "", t).strip()          # (2e), (irrégulier)...
    if "→" in t:
        t = t.split("→")[-1].strip()
    elif " = " in t:
        t = t.split(" = ", 1)[1].strip()
    m = re.match(r"^([VF])\b", t)
    if m and (len(t) == 1 or t[1] in " :(—"):
        t = m.group(1)
    return t.strip(" .")


def corr_items(corr):
    ol = corr.find("ol")
    if ol:
        return [clean_answer(li) for li in ol.find_all("li", recursive=False)]
    p = corr.select_one("p.ru") or corr.find("p")
    if p and "·" in p.get_text():
        return [x.strip(" .") for x in norm(p.get_text()).split("·")]
    return []


def table_cells(table):
    return [[norm(td.get_text()) for td in tr.find_all(["td", "th"])] for tr in table.find_all("tr")]


def find_corr(label, corrs):
    label = label.strip()
    for c in corrs:
        h = norm(c.select_one(".h").get_text(" "))
        if label.startswith("Ex."):
            if re.match(re.escape(label) + r"(?!\d)", h):
                return c
        elif label == "R" and h.lower().startswith("rappel"):
            return c
        elif len(label) > 1 and label.lower() in h.lower():
            return c
    return None


def wire_exercises(soup):
    corrs = soup.select(".correction .corr")
    for i, c in enumerate(corrs):
        c["id"] = f"corr-{i}"
    stats = {"ex": 0, "linked": 0, "answers": 0, "blanks": 0}
    for i, ex in enumerate(soup.select(".ex-block")):
        stats["ex"] += 1
        ex["data-ex"] = f"ex-{i}"
        num = ex.select_one(".num")
        corr = find_corr(num.get_text() if num else "", corrs)
        if corr is None:
            continue
        stats["linked"] += 1
        ex["data-corr"] = corr["id"]

        # listes : une case par ligne -> réponse = ligne correspondante de la correction
        ol = ex.find("ol")
        if ol:
            lis = ol.find_all("li", recursive=False)
            expected = corr_items(corr)
            one_blank = all(len(li.select(".blank")) == 1 for li in lis)
            if lis and one_blank and len(expected) == len(lis):
                for li, a in zip(lis, expected):
                    if a:
                        li.select_one(".blank")["data-a"] = a
                        stats["answers"] += 1

        # tableaux à remplir : cellule vide -> case ; réponse = même cellule dans la correction
        for t in ex.find_all("table"):
            ctab = corr.find("table")
            cells = table_cells(ctab) if ctab else None
            for r, tr in enumerate(t.find_all("tr")):
                for c, td in enumerate(tr.find_all(["td", "th"])):
                    if td.name == "td" and not norm(td.get_text()) and not td.find(True):
                        span = soup.new_tag("span", attrs={"class": "blank"})
                        if cells and r < len(cells) and c < len(cells[r]) and cells[r][c]:
                            span["data-a"] = cells[r][c]
                            stats["answers"] += 1
                        td.append(span)
        stats["blanks"] += len(ex.select(".blank"))
    return stats


# ---------------------------------------------------------------- chapitres
def rewrite_links(soup):
    """Les liens deviennent relatifs au dossier de la langue (l'appli les résout au chargement)."""
    for link in soup.find_all("link"):
        link.decompose()
    for a in soup.find_all("a", href=True):
        h = a["href"]
        if h.startswith("../../audio/"):
            a["href"] = "audio/" + h.rsplit("/", 1)[1]
            a["data-audio"] = a["href"]
        elif h.startswith("../../anki/"):
            a["href"] = "anki/" + h.rsplit("/", 1)[1]
            a["download"] = ""
        elif h.startswith("http"):
            a["target"] = "_blank"
            a["rel"] = "noopener"


def chapter(name, source):
    soup = BeautifulSoup((source / "src" / "chapitres" / f"{name}.html").read_text(encoding="utf-8"), "html.parser")
    head = soup.select_one(".chap-head")
    day_el = head.select_one(".day span")
    is_intro = name.startswith("J0")
    lid = "J0" if is_intro else name
    info = {
        "id": lid,
        "file": f"lecons/{lid}.html",
        "day": None if is_intro else int(day_el.get_text(strip=True)),
        "title": norm(head.select_one("h1").get_text(" ")),
        "ru": norm(head.select_one(".ru-title").get_text(" ")) if head.select_one(".ru-title") else "",
        "sub": norm(head.select_one(".sub").get_text(" ")) if head.select_one(".sub") else "",
        "sections": [],
        "audio": [],
        "anki": [],
        "pdf": None,
        "vocab": [],
    }
    for h2 in soup.find_all("h2"):
        h = BeautifulSoup(str(h2), "html.parser")
        for t in h.select(".tag"):
            t.decompose()
        info["sections"].append(norm(h.get_text(" ")))
    for tr in soup.select("table.vocab tr.v"):
        tds = tr.find_all("td")
        info["vocab"].append({
            "emo": tds[0].get_text(strip=True), "ru": norm(tds[1].get_text(" ")),
            "ph": norm(tds[2].get_text(" ")), "fr": norm(tds[3].get_text(" ")),
            "freq": norm(tds[4].get_text(" ")) if len(tds) > 4 else "",
        })
    if not is_intro:
        n = info["day"]
        for kind, label in (("vocabulaire", "Vocabulaire"), ("lecture", "Lecture")):
            f = source / "audio" / f"J{n}_{kind}.mp3"
            if f.exists():
                info["audio"].append({"kind": kind, "label": label, "src": f"audio/{f.name}"})
        if (source / "anki" / f"Russe_J{n}.apkg").exists():
            info["anki"].append(f"anki/Russe_J{n}.apkg")
        if (source / "chapitres_pdf" / f"Jour_{n}.pdf").exists():
            info["pdf"] = f"pdf/Jour_{n}.pdf"
    elif (source / "chapitres_pdf" / f"{name}.pdf").exists():
        info["pdf"] = f"pdf/{name}.pdf"

    rewrite_links(soup)
    stats = wire_exercises(soup)
    info["exercises"] = stats["ex"]
    info["checks"] = sum(m.get_text().count("☐") for m in soup.select(".memo"))
    body = "".join(str(c) for c in soup.body.contents).strip()
    out = OUT / info["file"]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(body + "\n", encoding="utf-8")
    return info, stats


# ---------------------------------------------------------------- fichiers copiés
def copy_assets(source):
    copied = []
    for src_dir, dst_dir, pat in (("audio", "audio", "*.mp3"), ("anki", "anki", "*.apkg"),
                                  ("chapitres_pdf", "pdf", "*.pdf")):
        dst = OUT / dst_dir
        dst.mkdir(parents=True, exist_ok=True)
        for f in sorted((source / src_dir).glob(pat)):
            t = dst / f.name
            if not t.exists() or t.stat().st_size != f.stat().st_size or t.stat().st_mtime < f.stat().st_mtime:
                shutil.copy2(f, t)
            copied.append(f"{dst_dir}/{f.name}")
    return copied


def version_of(files):
    h = hashlib.sha1()
    for f in sorted(files):
        p = OUT / f
        if p.is_file():
            h.update(f.encode())
            h.update(p.read_bytes())
    return h.hexdigest()[:10]


def update_index():
    langs = []
    for d in sorted(RESOURCES.iterdir()):
        cj = d / "course.json"
        if d.is_dir() and cj.exists():
            c = json.loads(cj.read_text(encoding="utf-8"))
            langs.append({"id": c["id"], "name": c["name"], "title": c["title"], "path": d.name + "/"})
    (RESOURCES / "index.json").write_text(json.dumps({"languages": langs}, ensure_ascii=False, indent=1), encoding="utf-8")
    return langs


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="dossier du cours de russe (lu seulement)")
    source = ap.parse_args().source.resolve()
    if not (source / "src" / "chapitres").is_dir():
        raise SystemExit(f"Cours introuvable : {source / 'src' / 'chapitres'}")
    print(f"Source : {source}")

    lessons = []
    for name in CHAPTERS:
        if not (source / "src" / "chapitres" / f"{name}.html").exists():
            continue
        info, st = chapter(name, source)
        lessons.append(info)
        print(f"  {info['id']}: {st['ex']} exercices ({st['linked']} reliés à la correction), "
              f"{st['blanks']} cases dont {st['answers']} avec réponse attendue, {len(info['vocab'])} mots")
    assets = copy_assets(source)
    week_deck = "anki/Russe_Semaine1.apkg" if (OUT / "anki/Russe_Semaine1.apkg").exists() else None

    # Fichiers gardés hors ligne (les PDF sont gardés seulement une fois ouverts : trop lourds).
    offline = [LANGUAGE["style"]] + [l["file"] for l in lessons] + [a for a in assets if a.startswith(("audio/", "anki/"))]
    course = dict(LANGUAGE, lessons=lessons, decks={"week": week_deck}, offline=offline, version=version_of(offline))
    (OUT / "course.json").write_text(json.dumps(course, ensure_ascii=False, indent=1), encoding="utf-8")
    langs = update_index()
    print(f"OK : {len(lessons)} leçons, {len(assets)} fichiers copiés, version {course['version']}, "
          f"langues disponibles : {', '.join(l['name'] for l in langs)}")


if __name__ == "__main__":
    main()
