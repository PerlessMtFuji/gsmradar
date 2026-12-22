# Licznik

Mały program na Cloudflare Workers, który liczy, ile instalacji programu GSMRadar było włączonych w danym dniu, tygodniu
i miesiącu. Zainstalowany program wysyła tylko `{"periods":["day","week","month"]}` — te okresy, które właśnie się
zaczęły. Licznik dodaje 1 do każdego z nich, z datą ustaloną po swojej stronie (czas w Polsce).

W bazie jest jedna tabela: `counts(period, count)`, np. `2026-12-22 | 14`. Adresu IP kod nigdzie nie zapisuje; służy
tylko do limitu 20 żądań na minutę. Logi żądań są wyłączone w `wrangler.jsonc`.

## Odczyt

W katalogu głównym projektu:

```
npm run licznik
```

Pokazuje po 31 ostatnich miesięcy, tygodni i dni, od najnowszych.

„Użytkownik” to instalacja, w której program był włączony. Dwa komputery to dwa. Liczba może być trochę za duża: ktoś
skasował dane programu, potwierdzenie zginęło po drodze albo ktoś celowo wysyła żądania.

## Uruchomienie na koncie Cloudflare

W tym katalogu (`licznik/`):

1. `npx wrangler login`
2. `npx wrangler d1 create gsmradar-licznik` i wpisanie wypisanego `database_id` do `wrangler.jsonc`
3. `npx wrangler d1 migrations apply gsmradar-licznik --remote`
4. `npx wrangler deploy` i wpisanie wypisanego adresu (`https://…workers.dev/`) do `USAGE_URL` w `src/main/usage.ts`

## Sprawdzenie u siebie

```
npx wrangler d1 migrations apply gsmradar-licznik --local
npx wrangler dev
curl -i -X POST -d '{"periods":["day"]}' http://localhost:8787/
```

Testy są w `tests/licznik/` i uruchamia je zwykłe `npm test`.
