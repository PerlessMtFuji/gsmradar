# Licznik

Mały program na Cloudflare Workers, który liczy, ile instalacji programu GSMRadar było włączonych w danym dniu, tygodniu
i miesiącu. Zainstalowany program wysyła tylko `{"periods":["day","week","month"]}` — te okresy, które właśnie się
zaczęły. Licznik dodaje 1 do każdego z nich, z datą ustaloną po swojej stronie (czas w Polsce).

Ten sam serwer przyjmuje pod adresem `/zgloszenie` zgłoszenia błędów, które użytkownik wysyła z ustawień programu.

W bazie są dwie tabele. `counts(period, count)` to licznik, np. `2026-12-22 | 14`. `reports` to zgłoszenia: dzień, wersja
programu, opis, kontakt, jeśli ktoś go podał, i spakowany zapis diagnostyczny, jeśli ktoś go dołączył. Adresu IP kod nigdzie nie
zapisuje; służy tylko do limitu na minutę: 20 żądań licznika i 5 zgłoszeń. Przy 1000 zgłoszeń serwer nie przyjmuje nowych, dopóki
nie usuniesz starych. Logi żądań są wyłączone w `wrangler.jsonc`.

## Odczyt

W katalogu głównym projektu:

```
npm run licznik
```

Pokazuje po 31 ostatnich miesięcy, tygodni i dni, od najnowszych.

„Użytkownik” to instalacja, w której program był włączony. Dwa komputery to dwa. Liczba może być trochę za duża: ktoś
skasował dane programu, potwierdzenie zginęło po drodze albo ktoś celowo wysyła żądania.

## Zgłoszenia błędów

```
npm run zgloszenia               # wszystkie, od najnowszego
npm run zgloszenia -- 5          # diagnostyka zgłoszenia 5 do pliku zgloszenia/5.json (poza gitem)
npm run zgloszenia -- --usun 5   # usuwa zgłoszenie 5 z serwera
```

Program sam o nowych nie powiadamia. Kontakt to dane osobowe, więc załatwione zgłoszenia usuwaj.

## Uruchomienie na koncie Cloudflare

W tym katalogu (`licznik/`):

1. `npx wrangler login`
2. `npx wrangler d1 create gsmradar-licznik` i wpisanie wypisanego `database_id` do `wrangler.jsonc`
3. `npx wrangler d1 migrations apply gsmradar-licznik --remote`
4. `npx wrangler deploy` i wpisanie wypisanego adresu (`https://…workers.dev/`) do `USAGE_URL` w `src/main/usage.ts`

Po zmianie w tym katalogu wystarczą kroki 3 i 4, w tej kolejności.

## Sprawdzenie u siebie

```
npx wrangler d1 migrations apply gsmradar-licznik --local
npx wrangler dev
curl -i -X POST -d '{"periods":["day"]}' http://localhost:8787/
```

Testy są w `tests/licznik/` i uruchamia je zwykłe `npm test`.
