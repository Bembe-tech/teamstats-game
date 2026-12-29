# Nocny trening bota 1v1 na domowym serwerze

Co noc o 1:00 bot gra sam ze sobą ok. 5 godzin i zostawia tylko zmiany, które wygrywają. Na końcu gra z wersją, która jest
teraz w grze. Potem przez 1,5 godziny skraca swoje speedruny na Australii. Używa najwyżej 3,5 rdzenia i 4 GB RAM, z najniższym priorytetem.

Wynik: `/opt/trening-bota/stan/trainer-bot.json.wynik.md` (procent wygranych na każdej mapie), liczby bota obok w
`trainer-bot.json`. Do gry trafiają dopiero po skopiowaniu do `teamstats/trainer-bot.json` i wypchnięciu gry.

## Postawienie (raz)

```sh
sudo useradd -r -m -d /opt/trening-bota -s /usr/sbin/nologin trening
# repozytorium gry jest prywatne: klucz tylko do odczytu w /opt/trening-bota/.ssh (GitHub > repo > Settings > Deploy keys)
sudo -u trening git clone --depth 1 -b main git@github.com:<właściciel>/teamstats-game.git /opt/trening-bota/app
sudo cp /opt/trening-bota/app/home-server/trening-bota.service /opt/trening-bota/app/home-server/trening-bota.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now trening-bota.timer
```

- Od razu, bez czekania na noc: `sudo systemctl start --no-block trening-bota`
- Podgląd: `journalctl -u trening-bota -f`
- Stop na tę noc: `sudo systemctl stop trening-bota` (postęp zostaje), na stałe: `sudo systemctl disable --now trening-bota.timer`
