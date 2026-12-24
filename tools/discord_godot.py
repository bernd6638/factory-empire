"""Kündigt eine neue Godot-Version im Discord an (GitHub-Workflow "Godot-Version ankündigen", nur manuell).

Version kommt aus der Umgebungsvariable GODOT_VERSION. Nutzt denselben Webhook (Secret DISCORD_WEBHOOK),
denselben Ping und dieselben TikTok-/Discord-Links wie die normalen Update-Meldungen.
"""

import datetime
import json
import os
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import discord_notify as N  # noqa: E402


def build_message(version):
    dl = f"https://github.com/{N.REPO}/releases/download/godot-v{version}/"
    fields = [
        {"name": "🎮  Neue Engine", "value": "Factory Empire läuft jetzt auch auf **Godot** – mit schickerer Grafik, "
                                             "flüssigerer Darstellung und echtem Licht & Schatten.", "inline": False},
        {"name": "🏭  Alles dabei", "value": "Alle Maschinen, Forschung, Markt, Aufträge mit LKW, Mond mit Rakete – "
                                            "gleiche Regeln und Werte wie in der normalen Version.", "inline": False},
        {"name": "👥  Cross-Play", "value": "Godot-Spieler können normalen Servern beitreten und selbst hosten – "
                                           "spielt zusammen, egal welche Version!", "inline": False},
        {"name": "🏆  Shop & Erfolge", "value": "42 Erfolge, Skins mit 3D-Vorschau, Kisten und das tägliche Glücksrad.",
         "inline": False},
        {"name": "📖  Tutorial & 9 Sprachen", "value": "Geführter Einstieg für neue Spieler, und das Spiel startet in deiner Sprache.",
         "inline": False},
        {"name": "📥 Jetzt herunterladen (Beta):",
         "value": f"🪟 **[Windows]({dl}FactoryEmpire-Godot-Windows-v{version}.zip)**   ·   "
                  f"🍎 **[Mac]({dl}FactoryEmpire-Godot-macOS-v{version}.zip)**   ·   "
                  f"🐧 **[Linux]({dl}FactoryEmpire-Godot-Linux-v{version}.tar.gz)**\n"
                  "Entpacken und starten. Mac: beim ersten Start Rechtsklick ➜ „Öffnen“.", "inline": False},
    ]
    tiktok = (os.environ.get("TIKTOK_URL") or N.TIKTOK_URL).strip()
    invite = (os.environ.get("DISCORD_INVITE") or N.DISCORD_INVITE).strip()
    social = [x for x in ((f"🎵 **[TikTok: Factory Empire]({tiktok})**" if tiktok else ""),
                          (f"💬 **[Discord-Server von Factory Empire]({invite})**" if invite else "")) if x]
    if social:
        fields.append({"name": "🔗 Folge uns & lade Freunde ein:", "value": "\n".join(social), "inline": False})
    embed = {
        "author": {"name": "FACTORY EMPIRE  ·  GODOT-VERSION", "icon_url": f"{N.REPO_RAW}/logo.png"},
        "title": f"✨ Factory Empire {version} – jetzt auch auf Godot!",
        "color": 0xFA9E28,
        "fields": fields,
        "thumbnail": {"url": f"{N.REPO_RAW}/logo.png"},
        "footer": {"text": "Beta – Feedback gerne hier im Discord!  ·  Die normale Version bleibt wie gewohnt",
                   "icon_url": f"{N.REPO_RAW}/logo.png"},
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }
    if os.path.exists(os.path.join(N.ROOT, "updates", f"promo_godot_{version}.jpg")):
        embed["image"] = {"url": f"{N.REPO_RAW}/updates/promo_godot_{version}.jpg"}
    role = (os.environ.get("DISCORD_ROLE_ID") or N.ROLE_ID).strip()
    allowed, ping = {"parse": []}, ""
    if role.lower() in ("everyone", "@everyone"):
        ping, allowed = "@everyone", {"parse": ["everyone"]}
    elif role.isdigit():
        ping, allowed = f"<@&{role}>", {"roles": [role]}
    content = "\n".join(x for x in (ping, "# 🚀 FACTORY EMPIRE AUF GODOT IST DA!",
                                       "### Die neue Godot-Version gibt es jetzt als Beta zum Download 🎉") if x)
    return {"username": "Factory Empire", "avatar_url": f"{N.REPO_RAW}/logo.png",
            "content": content, "embeds": [embed], "allowed_mentions": allowed}


def main():
    version = os.environ.get("GODOT_VERSION", "").strip()
    if not version:
        print("GODOT_VERSION fehlt")
        return 1
    payload = build_message(version)
    hook = os.environ.get("DISCORD_WEBHOOK", "").strip()
    if not hook:
        print("Kein DISCORD_WEBHOOK gesetzt – würde senden:")
        print(json.dumps(payload, ensure_ascii=False, indent=1))
        return 0
    req = urllib.request.Request(hook, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json", "User-Agent": "FactoryEmpireBot"})
    with urllib.request.urlopen(req, timeout=15) as r:
        print("Discord:", r.status)
    return 0


if __name__ == "__main__":
    sys.exit(main())
