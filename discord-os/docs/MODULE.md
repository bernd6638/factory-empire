# Module & Slash-Commands

Alle Module lassen sich im Dashboard unter **Plugins** einzeln aktivieren. Bei einem deaktivierten Modul antworten seine Befehle mit einem Hinweis, seine automatischen Aktionen ruhen.

## Kern (immer aktiv)

- Synchronisiert Server, Mitgliederprofile, Beitritte und Austritte.
- Sammelt die Statistik (Nachrichten, Voice-Minuten, Online-Zahl).
- Sendet alle 15 s den Bot-Status (Heartbeat) und liefert dem Dashboard die Daten zu Rollen, Kanälen und Mitgliedern.

| Befehl | Beschreibung |
|---|---|
| `/serverinfo` | Informationen über den Server |
| `/dashboard` | Link zum Dashboard |

## Moderation

| Befehl | Berechtigung | Beschreibung |
|---|---|---|
| `/warn mitglied [grund]` | Timeout vergeben | Verwarnung, löst ggf. Eskalation aus |
| `/timeout mitglied dauer [grund]` | Timeout vergeben | z. B. `10m`, `2h`, `1d` (max. 28 Tage) |
| `/untimeout mitglied [grund]` | Timeout vergeben | Timeout aufheben |
| `/kick mitglied [grund]` | Mitglieder kicken | |
| `/ban mitglied [dauer] [nachrichten_loeschen] [grund]` | Mitglieder bannen | Mit `dauer` temporärer Bann, wird automatisch aufgehoben |
| `/unban user_id [grund]` | Mitglieder bannen | |
| `/note mitglied grund` | Timeout vergeben | Interne Notiz (Fallakte) |
| `/warnings mitglied` | Timeout vergeben | Moderationshistorie |
| `/case nummer` | Timeout vergeben | Fall anzeigen |
| `/purge anzahl [mitglied]` | Nachrichten verwalten | Bis zu 100 Nachrichten löschen (jünger als 14 Tage) |

**Einstellungen:** DM an Betroffene, Begründungspflicht, Protokollkanal, geschützte Rollen, Verfall von Verwarnungen, Eskalationsstufen (z. B. 3 Verwarnungen → 1 h Timeout, 5 → Kick).

Jede Aktion prüft die Bot-Rechte, die Rollenhierarchie von Bot und Moderator sowie geschützte Rollen. Daraus entsteht ein Fall mit fortlaufender Nummer.

## Auto-Moderation

| Regel | Erkennung |
|---|---|
| Spam | X Nachrichten in Y Sekunden, N-mal dieselbe Nachricht, zu viele Erwähnungen |
| Anti-Invite | Fremde Discord-Einladungen (eigene optional erlaubt) |
| Anti-Link | Links zu nicht freigegebenen Domains (Subdomains inklusive) |
| Wortfilter | Wortliste mit `*`-Platzhaltern, reguläre Ausdrücke, Normalisierung gegen Leetspeak, Wiederholungen und Akzente |
| Großschreibung | Anteil Großbuchstaben ab Mindestlänge |
| Anti-Raid | N Beitritte in X Sekunden lösen eine Raid-Sperre aus (Alarm, Timeout, Kick oder Bann für weitere Beitritte). Mindestalter für Konten |

Für jede Regel lässt sich die Aktion wählen: löschen, verwarnen, Timeout, kicken oder bannen. Mitglieder mit „Nachrichten verwalten“ oder Administrator sind ausgenommen. Zusätzlich lassen sich Kanäle und Rollen ausnehmen. Bearbeitete Nachrichten werden ebenfalls geprüft.

## Logging

Mögliche Ereignisse: Nachricht gelöscht, gesammelt gelöscht und bearbeitet, Beitritt und Austritt, Rollen- und Nickname-Änderungen, Rollen und Kanäle erstellt, geändert und gelöscht, Voice-Beitritt, -Wechsel und -Austritt, Moderation, Auto-Moderation, Raid, Tickets, Serveränderungen.

Jedes Ereignis wird in der Datenbank gespeichert, live an das Dashboard gesendet und optional als Embed in einen Kanal pro Kategorie gepostet. Weitere Funktionen: CSV-Export, Aufbewahrungsdauer, ignorierte Kanäle.

## Level & XP

| Befehl | Beschreibung |
|---|---|
| `/rank [mitglied]` | Level, Fortschritt, Rang |
| `/leaderboard [zeitraum]` | Rangliste gesamt, 7 Tage oder 30 Tage |

- XP pro Nachricht als Zufallswert zwischen Min und Max, Cooldown, Voice-XP pro Minute (mind. 2 Personen, nicht taub geschaltet).
- Multiplikatoren: global, pro Rolle (höchster zählt) und pro Kanal.
- Levelkurven: Standard `5·L² + 50·L + 100`, linear oder exponentiell. Ändert sich die Kurve, werden alle Level neu berechnet.
- Belohnungen pro Level: Rolle und Coins (Economy). Rollen lassen sich stapeln oder es zählt nur die höchste. „Rollen synchronisieren“ wendet die Belohnungen nachträglich an.
- Level-Up-Nachricht mit Platzhaltern. Ein Level-Up kann auch Automatisierungen auslösen.

## Willkommen

Begrüßungsnachricht (Text oder Embed mit Avatar), Abschiedsnachricht, DM an neue Mitglieder, automatische Rollen für Menschen und Bots (optional verzögert), Testnachricht aus dem Dashboard.

## Tickets

| Befehl | Beschreibung |
|---|---|
| `/ticket add/remove mitglied` | Mitglied zum Ticket hinzufügen oder entfernen (Support) |
| `/ticket claim` | Ticket übernehmen |
| `/ticket priority stufe` | Priorität setzen |
| `/ticket close [grund]` | Ticket schließen (Ersteller oder Support) |

**Ablauf:**

1. Das Panel wird aus dem Dashboard gesendet: bis zu 5 Kategorien als Buttons, darüber als Auswahlmenü.
2. Das Mitglied gibt in einem Formular einen Betreff ein.
3. Der Bot legt einen privaten Kanal an, sichtbar für Ersteller, Support-Rollen und Bot.
4. Im Kanal gibt es Buttons zum Übernehmen und Schließen sowie ein Auswahlmenü für die Priorität.
5. Beim Schließen wird das Transkript gespeichert (Datenbank, Transkript-Kanal als `.txt`, DM an den Ersteller). Der Kanal wird danach gelöscht oder archiviert.

Im Dashboard kannst du Tickets live mitlesen, antworten, übernehmen, die Priorität ändern, sie schließen, Transkripte herunterladen und Statistiken ansehen (Ø Reaktions- und Lösungszeit).

## Economy (virtuell)

| Befehl | Beschreibung |
|---|---|
| `/balance [mitglied]` | Wallet, Bank, Job, Firma, Rang |
| `/daily` | Tägliche Belohnung mit Streak-Bonus |
| `/work` | Arbeiten (Lohn aus Job oder Standard), Firmenbonus |
| `/pay mitglied betrag` | Überweisung (optional mit Steuer) |
| `/deposit` · `/withdraw betrag/alles` | Bank |
| `/shop` · `/buy gegenstand [menge]` · `/inventory` | Shop und Inventar (Rollen-Artikel vergeben die Rolle) |
| `/trade mitglied …` | Handelsangebot (Geld und/oder Gegenstände), Annehmen per Button, 10 Minuten gültig |
| `/job list/join/quit` | Jobs mit Mindestlevel |
| `/company create/info/join/leave/deposit/payout/toggle` | Firmen mit Kasse |
| `/richest` | Rangliste nach Vermögen |

Alle Geldbewegungen sind atomar, ein negativer Kontostand ist ausgeschlossen. Jede Bewegung wird als Transaktion protokolliert. Im Dashboard verwaltest du Shop, Jobs, Firmen und Kontostände (Admin-Korrektur wird protokolliert).

## Automatisierungen

| Auslöser | Konfiguration |
|---|---|
| Mitglied tritt bei / verlässt | – |
| Nachricht enthält | Wörter, Modus (enthält, exakt, beginnt mit, Regex), Kanäle |
| Reaktion | Nachrichten-ID, Emoji |
| Rolle erhalten | Rolle |
| Level erreicht | Level oder jedes Level |
| Zeitplan | Cron-Ausdruck mit Zeitzone |
| Inaktivität | Tage ohne Nachricht (stündliche Prüfung, einmal pro Mitglied) |

**Bedingungen:** Bots ignorieren, erforderliche Rollen, ausgeschlossene Rollen.
**Aktionen:** Nachricht senden (Text oder Embed), Discord-Umfrage senden (2–10 Antworten, Laufzeit bis 32 Tage), antworten, DM, Rolle hinzufügen oder entfernen, Reaktion, Nachricht löschen, Timeout. Jede Aktion kann um bis zu 15 Minuten verzögert werden.
**Platzhalter:** `{user} {username} {userId} {server} {memberCount} {channel} {level} {days} {date}`.

Ein Schutz gegen Endlosschleifen begrenzt die Ausführungen pro Minute. Fehler werden pro Regel angezeigt. Ein Testlauf ist direkt aus dem Dashboard möglich.

| Befehl | Beschreibung |
|---|---|
| `/remind in nachricht` | Erinnerung (max. 1 Jahr, 25 offene pro Nutzer) |

## Voice-Manager

Join-to-Create-Kanäle: Wer beitritt, bekommt einen eigenen Kanal mit Namensvorlage, Limit und den Rechten der Kategorie. Leere Kanäle werden gelöscht, optional verzögert. Nach einem Neustart räumt der Bot verwaiste Kanäle auf.

| Befehl | Beschreibung |
|---|---|
| `/voice name` · `/voice limit` | Umbenennen, Limit (abschaltbar) |
| `/voice lock` · `/voice unlock` | Sperren (abschaltbar) |
| `/voice claim` | Kanal übernehmen, wenn der Besitzer weg ist |
| `/voice transfer mitglied` · `/voice kick mitglied` | Besitz übertragen, Mitglied entfernen |

## Giveaways (Giveaway Manager 2.0)

Gewinnspiele werden im Dashboard erstellt: Preis, Beschreibung, Bild, Farbe, Anzahl Gewinner, sofortiger oder geplanter Start, Ende und Erinnerung vor dem Ende. Der Bot veröffentlicht sie im gewählten Kanal. Mitglieder nehmen per Button teil, ein zweiter Klick zieht die Teilnahme zurück.

- **Teilnahmebedingungen:** benötigte Rollen (eine davon), ausgeschlossene Rollen, Mindestdauer auf dem Server, Mindestalter des Discord-Kontos, nur verifizierte Mitglieder (Membership Screening), maximale Teilnehmerzahl.
- **Steuerung:** pausieren (die pausierte Zeit wird ans Ende angehängt), fortsetzen, verlängern, vorzeitig beenden, abbrechen, archivieren, löschen.
- **Gewinner:** automatische Ziehung zum Endzeitpunkt, Bekanntgabe im Kanal (Antwort auf das Gewinnspiel) und optional per DM. Ersatzgewinner: einen Gewinner ersetzen oder einen zusätzlichen ziehen.
- **Manipulationsschutz (Commit-Reveal):** Beim Erstellen wird ein geheimer 256-Bit-Zufallswert erzeugt, im Embed steht nur seine SHA-256-Prüfsumme. Nach dem Ende wird er offengelegt. Die Reihenfolge ergibt sich aus `HMAC-SHA256(seed, userId)` aufsteigend. Wer den Server verlassen hat, wird übersprungen. Unter „Fairness-Nachweis“ ist alles nachrechenbar.
- **Dashboard:** aktive, geplante, beendete und archivierte Gewinnspiele mit Live-Countdown und Live-Teilnehmerzahl. Pro Gewinnspiel ein Teilnahmeverlauf (Diagramm), eine Teilnehmerliste mit Suche und eine Gewinnerübersicht. Dazu Statistiken: Teilnahmen, einzigartige Teilnehmer, Top-Teilnehmer.
- **Einstellungen:** Button-Text und -Emoji, Rolle, die beim Start angepingt wird, Gewinner-DM sowie Vorlagen für die Bekanntgabe und die Erinnerung.

## RAD & Wahlen (Wahlen & Beschlüsse)

**Wahlen** werden im Dashboard unter „RAD & Wahlen“ gestartet. Die Vorlage „RAD-Wahl alle 3 Monate“ füllt alles passend aus.

1. **Kandidatur:** Mitglieder klicken in Discord auf „Kandidieren“ und stellen sich kurz vor. „Zurückziehen“ beendet die Kandidatur. Admins können Kandidaten auch im Dashboard eintragen oder entfernen.
2. **Abstimmung:** Startet automatisch nach der Kandidaturphase. „Abstimmen“ öffnet eine nur für dich sichtbare Auswahl mit so vielen Stimmen, wie eingestellt sind. Die Stimme lässt sich bis zum Ende ändern.
3. **Auszählung:** Gewählt sind die Kandidaten mit den meisten Stimmen. Bei Gleichstand entscheidet die frühere Kandidatur. Der Bot verkündet das Ergebnis und vergibt die Rolle. Mit „Bisherige Rolleninhaber ersetzen“ verlieren nicht Gewählte die Rolle.
4. **Amtszeit & Wiederholung:** Nach Ablauf der Amtszeit wird die Rolle entzogen, außer jemand wurde inzwischen wiedergewählt. Mit „Automatisch wiederholen“ (z. B. 90 Tage) startet die nächste Wahl von selbst.

- **Geheim:** Pro Stimme wird nur `HMAC-SHA256(ENCRYPTION_KEY, "election:<id>:<userId>")` gespeichert. So erkennt der Bot doppelte Stimmen, aber niemand kann sehen, wer wen gewählt hat – auch kein Admin, auch nicht in der Datenbank. Das Dashboard zeigt nur Summen und den Zeitverlauf der Beteiligung.
- **Bedingungen:** Rollen fürs Wählen und fürs Kandidieren getrennt einstellbar, dazu eine Mindestdauer auf dem Server.

**Beschlüsse** sind Ja/Nein/Enthaltung-Abstimmungen, ebenfalls geheim: wahlweise einfache oder Zwei-Drittel-Mehrheit, optional ein Quorum (Enthaltungen zählen dafür mit) und eine Einschränkung auf bestimmte Rollen (z. B. nur der RAD). Während der Abstimmung ist nur die Beteiligung sichtbar, das Ergebnis erst am Ende.

## Reaktionsrollen

Rollen-Panels mit bis zu 25 Rollen, als Buttons oder als Auswahlmenü. Drei Verhaltensweisen stehen zur Wahl:

- **Umschalten:** Ein Klick gibt die Rolle, ein zweiter nimmt sie wieder weg.
- **Nur eine:** Wer eine neue Rolle wählt, verliert die anderen aus diesem Panel, z. B. bei Namensfarben.
- **Nur hinzufügen:** Rollen werden nie entfernt, z. B. für „Regeln akzeptiert“.

Das Dashboard zeigt eine Live-Vorschau und warnt, wenn die Bot-Rolle zu niedrig steht. „Erneut senden“ repariert ein gelöschtes Panel.

## Community-Tools

- **Verifizierung:** Panel mit Button (ein Klick) oder Sicherheitscode (Code abtippen, max. 3 Versuche, 5 Minuten gültig). Dazu die Rolle „Verifiziert“, optional „Unverifiziert“ beim Beitritt, ein Mindestalter des Discord-Kontos und ein automatischer Kick nach X Minuten ohne Verifizierung. Die Statistik zeigt Verifizierte, Fehlversuche, Kicks und Wartende.
- **Starboard:** Erreicht eine Nachricht genug Reaktionen mit dem eingestellten Emoji (Unicode oder eigenes Emoji), kopiert der Bot sie in die Hall of Fame. Die Sterne werden live mitgezählt. Optional zählen eigene Sterne nicht, und Beiträge verschwinden wieder unter der Schwelle.
- **Zähl-Kanal:** Gemeinsam hochzählen. Dabei gilt: nicht zweimal hintereinander, Rechnungen wie `6*7` sind erlaubt (sicherer Parser, kein `eval`), bei Fehlern geht es wahlweise von vorne los, und Rekorde sowie Hunderter werden gefeiert. Wird die zuletzt gezählte Zahl gelöscht, sagt der Bot die nächste an.
- **Statistik-Kanäle:** gesperrte Sprachkanäle als Live-Zähler. Platzhalter: `{members}` `{humans}` `{bots}` `{online}` `{voice}` `{boosts}` `{boostTier}` `{channels}` `{roles}` `{messagesToday}` `{record}`. Discord erlaubt nur zwei Umbenennungen pro 10 Minuten, deshalb aktualisiert der Bot alle 10 Minuten und nur bei Änderungen.
- **Wochenbericht:** Zu einem festen Wochentag und einer festen Uhrzeit (Zeitzone einstellbar) postet der Bot Nachrichten, aktive Mitglieder, Voice-Minuten, Mitgliederwachstum, Moderation, Giveaways und Tickets, jeweils mit Vergleich zur Vorwoche, dazu die Top-Schreiber und die Voice-Spitzenreiter.

## Vorschläge

Mitglieder reichen Ideen mit `/vorschlag` ein (ohne Text öffnet sich ein großes Eingabefeld). Der Bot postet sie nummeriert im Vorschlags-Kanal, mit 👍/👎-Buttons und optional einem Diskussions-Thread. Ein zweiter Klick nimmt die Stimme zurück. Das Team setzt den Status im Dashboard oder mit `/vorschlag-status`: Offen, Wird geprüft, Angenommen, Umgesetzt, Abgelehnt – jeweils mit Begründung, die im Beitrag erscheint und dem Autor per DM geschickt wird. Bei „Umgesetzt“ und „Abgelehnt“ wird die Abstimmung geschlossen und der Thread archiviert. Optional: anonyme Vorschläge, Wartezeit zwischen zwei Vorschlägen.

## Umfragen

Umfragen mit 2–10 Antworten (eigene Emojis möglich), erstellt im Dashboard oder mit `/umfrage frage antworten:"A | B | C"`. Abgestimmt wird per Button, das Ergebnis aktualisiert sich live als Balken. Optional: Mehrfachauswahl, Zeitlimit mit automatischer Auswertung, Beschränkung auf Rollen und öffentliche Umfragen (Button „Wer hat was gewählt?“).

## Reputation

`/rep @Name [Grund]` gibt +1 Reputation. Mit der automatischen Danke-Erkennung zählt auch „Danke @Name“ (oder eine Antwort mit „danke“) – der Bot reagiert dann mit 💖. Wartezeiten verhindern Missbrauch: allgemein (Standard 12 h) und pro Person (Standard 24 h). `/reputation` zeigt Stand, Platz und Rangliste. Im Dashboard gibt es Rangliste, Verlauf, Korrekturen durch das Team und Belohnungsrollen („ab 10 Reputation → Rolle Helfer“).

## Einladungs-Tracker

Vergleicht beim Beitritt die Nutzungszähler aller Einladungen und erkennt so, wer wen eingeladen hat (auch Einmal-Einladungen und den Vanity-Link). Gezählt werden gesamt, wieder gegangen und neue Konten (Fake-Verdacht, Standard: jünger als 7 Tage); „gültig“ ist der Rest. Optional meldet der Bot jeden Beitritt in einem Log-Kanal und vergibt Belohnungsrollen. Befehl: `/einladungen [@Name]`. Benötigt die Bot-Berechtigung „Server verwalten“.

## Team-Manager

- **Bewerbungen:** Formulare mit bis zu 5 Fragen (Discord-Limit). Der Bot postet ein Panel mit „Jetzt bewerben“-Button, das Formular öffnet sich direkt in Discord. Bewerbungen landen im Eingangs-Kanal mit Annehmen/Ablehnen-Buttons und im Dashboard. Bei Annahme werden Rollen vergeben, die Entscheidung geht per DM an den Bewerber. Wartezeit für erneute Bewerbungen, Formulare können geöffnet und geschlossen werden.
- **Schichten:** `/schicht start`, `/schicht ende`, `/schicht status`. Optional gibt es während der Schicht eine Dienst-Rolle und ein Schicht-Log. Vergessene Schichten werden nach einem Zeitlimit automatisch beendet. Das Dashboard zeigt, wer gerade im Dienst ist, und die Dienstzeiten der letzten 7 und 30 Tage.
- **Aufgaben:** Kanban-Board (Zu erledigen, In Arbeit, Erledigt) mit Priorität, Fälligkeit und Zuständigen. Zuständige bekommen eine DM bei Zuweisung und bei Fälligkeit. In Discord: `/aufgaben` und `/aufgaben erledigt:<Nummer>`.

## Server-Backup

Sichert Rollen (Name, Farbe, Rechte, Reihenfolge), Kanäle und Kategorien (Thema, Slowmode, Berechtigungen), Servereinstellungen und alle Dashboard-Einstellungen. Backups laufen automatisch (Standard: wöchentlich, die letzten 5 bleiben), manuell auf Knopfdruck und als JSON-Download. Die **Wiederherstellung ist sicher**: Es werden nur fehlende Rollen und Kanäle angelegt (nach Name und Typ), nichts wird gelöscht oder überschrieben. Eine Vorschau zeigt vorher genau, was angelegt würde. Wiederherstellen darf nur der Server-Besitzer, mit Bestätigung durch Eintippen.

## Social Feed

Postet neue Beiträge automatisch in einen Kanal:

- **YouTube:** Kanal-Adresse mit @Name oder Kanal-ID, neue Videos.
- **Reddit:** neue Beiträge eines Subreddits.
- **GitHub:** neue Releases eines Repositorys.
- **RSS/Atom:** jede Website mit Feed.

Beim Hinzufügen prüft das Dashboard, ob der Feed lesbar ist. Bereits vorhandene Beiträge werden nicht nachgepostet. Nachricht mit Platzhaltern (`{title}` `{url}` `{author}` `{feed}` `{date}`), optional mit Rollen-Ping. Abfrage alle 10 Minuten (einstellbar), höchstens 3 neue Beiträge pro Abfrage. Nach 20 Fehlern in Folge pausiert ein Feed automatisch.

## Server-Rückblick

Monats- und Jahresrückblick wie Spotify Wrapped. Das Dashboard („Server-Rückblick“) zeigt für jeden Monat und jedes Jahr:

- den **Server-Charakter** nach der aktivsten Uhrzeit: Nachteulen, Frühaufsteher, Feierabend-Gang usw.
- **Nachrichten**, **aktive Mitglieder** (mit Vergleich zum Vorzeitraum), **Voice-Zeit** und **Neuzugänge**
- die **Stars**: fleißigste Schreiber, Voice-Könige, die Hilfsbereitesten (Reputation), die besten Einlader und den Star der Hall of Fame
- den **Rekordtag**, die **Lieblingsuhrzeit** und den **Lieblingswochentag**, dazu Diagramme pro Tag, Wochentag und Uhrzeit
- Giveaways, Vorschläge, Umfragen, Wahlen, Tickets und den Zähl-Rekord

„In Discord posten“ schickt den Rückblick als zwei Embeds in einen Kanal. Automatisch geht der Monatsrückblick am 1. jedes Monats raus und der Jahresrückblick am 1. Januar, jeweils zur eingestellten Uhrzeit (deutsche Zeit).

## App & Benachrichtigungen

- **Als App installieren:** Das Dashboard ist eine installierbare Web-App (PWA). Auf Android, Windows und Mac geht das über **Profilbild → App installieren** oder über das Installations-Symbol in der Adressleiste. Auf dem iPhone: Safari → Teilen → „Zum Home-Bildschirm“. Die App startet im Vollbild mit eigenem Symbol. Ohne Verbindung zeigt sie eine Offline-Seite.
- **Benachrichtigungen (Desktop & Handy):** 🔔 Glocke → Zahnrad → „Einschalten“. Auch bei geschlossenem Dashboard kommen Benachrichtigungen zu Raids, Moderation, Tickets, Bewerbungen, Vorschlägen, Wahlergebnissen, Giveaways und fehlgeschlagenen Automatisierungen. Welche Arten du bekommst, wählst du selbst; Auto-Mod ist standardmäßig aus, weil es sehr viele Meldungen sein können. Ein Klick auf die Benachrichtigung öffnet die passende Seite.
  - Ist das Dashboard des Servers gerade sichtbar, erscheint die Meldung nur in der Glocke, damit nichts doppelt kommt.
  - Gesendet wird nur an Geräte von Moderatoren und Admins. Hat jemand ein Gerät 14 Tage lang nicht mit dem Dashboard geöffnet, bekommt es keine Benachrichtigungen mehr, bis es wieder geöffnet wird. So erhalten ehemalige Team-Mitglieder keine Meldungen mehr.
  - Voraussetzung ist eine **https-Adresse** (z. B. die Tailscale-Adresse `https://…ts.net`). Auf dem iPhone funktioniert Push nur in der installierten App (iOS 16.4 oder neuer).
  - Die nötigen Schlüssel (VAPID) erzeugt Discord OS beim ersten Start selbst und speichert sie in der Datenbank. Wer eigene verwenden will, setzt `VAPID_PUBLIC_KEY` und `VAPID_PRIVATE_KEY` in der `.env`.

## Pings (wer wird erwähnt?)

Überall, wo der Bot aus dem Dashboard heraus etwas postet, gibt es dieselbe Auswahl **„Wer soll gepingt werden?“**:

- **@everyone / @here / keins**
- **beliebig viele Rollen**
- **einzelne Mitglieder** (Suche nach Name)

Gepingt wird genau die Auswahl, andere Erwähnungen im Text lösen keinen Ping aus. Die Auswahl gibt es an diesen Stellen:

- **Nachrichten/Ankündigungen:** pro Nachricht. Zusätzlich lässt sich einstellen, ob selbst geschriebene @Erwähnungen im Text pingen.
- **Tickets:**
  - bei jedem neuen Ticket (zusätzlich zu den Support-Rollen) und pro Kategorie
  - beim Antworten aus dem Dashboard über das @-Symbol neben dem Senden-Knopf
- **Giveaways, Umfragen, Wahlen & Beschlüsse:** beim Erstellen, vorbelegt mit dem Standard aus den Einstellungen des Moduls
- **Social Feed:** pro Feed
- **Server-Rückblick:** beim Posten und als Standard für den automatischen Rückblick
- **Automatisierungen:** bei den Aktionen „Nachricht senden“ und „Umfrage senden“

Für @everyone, @here und Rollen, die nicht erwähnbar sind, braucht der Bot die Berechtigung „@everyone, @here und alle Rollen erwähnen“. Das Dashboard weist darauf hin, wenn sie fehlt. Bisherige Einstellungen mit einer einzelnen Ping-Rolle werden automatisch übernommen.

## Control Center

Die Startseite des Dashboards zeigt live:

- Status von Bot, Backend, PostgreSQL und Redis, jeweils mit Antwortzeit
- einen Health-Score, berechnet aus Dienststatus und Warnungen
- Kennzahlen mit Verlauf
- Systemwarnungen: Bot offline, fehlende Rechte, Modulfehler, Raid-Sperre, fehlerhafte Automatisierungen
- Live-Aktivität, laufende Gewinnspiele, offene Tickets, anstehende und letzte Automatisierungen, Modulstatus
- Schnellaktionen

Welche Widgets angezeigt werden, legst du über „Widgets“ fest.

## Oberfläche

- **Globale Suche** (Strg/⌘ + K): Seiten, Schnellaktionen und Mitglieder.
- **Benachrichtigungszentrum:** Moderationsfälle, Auto-Mod, Raids, neue Tickets, beendete Gewinnspiele und fehlgeschlagene Automatisierungen, jeweils live.
- **Schnellaktionen:** Gewinnspiel erstellen, Umfrage sofort starten, Nachricht senden, Moderationsaktion, Automatisierung erstellen, Statistiken öffnen.
- **Sidebar:** Kategorien einklappbar, die ganze Sidebar lässt sich zur Icon-Leiste verkleinern. Die Einstellungen werden im Browser gespeichert.
