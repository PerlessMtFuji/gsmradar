# Wycena Części

Jedno wyszukanie części w kilku hurtowniach GSM naraz, z cenami takimi, jakie widzisz po zalogowaniu.

Obsługiwane hurtownie: mar-cell.pl, gsmok.pl, magboss.pl, mobilesentrix.eu, mobileparts.shop, ccsonline.biz.pl.

## Używanie

1. Wpisz frazę (np. `lcd iphone 13`) i naciśnij Enter.
2. Wyniki ze wszystkich hurtowni pojawiają się na jednej liście, od najtańszych. Pasek pod polem pokazuje stan każdej hurtowni.
3. Kliknięcie wiersza otwiera stronę produktu w oknie tej hurtowni.

**Tylko pasujące** ukrywa wyniki, które nie zawierają wszystkich słów frazy (z synonimami: `lcd` = `wyświetlacz` = `ekran`…)
albo dotyczą innego wariantu modelu (`iphone 13` nie pokaże `13 Pro Max`). Pod listą widać, ile wyników ukryto.

Ceny w złotówkach są przeliczane do jednego trybu (netto albo brutto, do wyboru w ustawieniach ⚙), żeby dało się je porównać.
Cena ze znakiem `≈` została przeliczona; oryginał ze sklepu widać po najechaniu myszką.
Ceny w euro i ceny, których nie dało się pewnie odczytać, są w osobnych grupach pod listą.

Sklepy zagraniczne (mobilesentrix, mobileparts) szukają po angielsku — dla nich lepiej działa `display iphone 13` niż `wyświetlacz`.

## Logowanie do hurtowni

Kliknij nazwę hurtowni na pasku, a w jej oknie wybierz z menu **Strona logowania** i zaloguj się jak w zwykłej przeglądarce.
Program nie zna Twoich haseł — pamięta tylko sesję, tak jak przeglądarka. **Wyczyść sesję** w menu wylogowuje.

Stany na pasku: `zaloguj` (sesja wygasła), `wymaga weryfikacji` (sklep pokazał captchę — kliknij i rozwiąż ją w oknie),
`błąd: nie rozpoznano strony` (sklep zmienił wygląd, wtyczka wymaga poprawki).

## Gdy hurtownia przestaje działać

W oknie hurtowni wyszukaj cokolwiek ręcznie i wybierz **Zapisz stronę do diagnostyki**.
Plik trafia do `Dokumenty\WycenaCzesci\diagnostyka` — na jego podstawie poprawia się wtyczkę.
Zapis może zawierać Twoje ceny hurtowe i dane konta, więc nie udostępniaj go publicznie.

## Dla programisty

```
npm install
npm run dev        # uruchom z podglądem zmian
npm test           # testy
npm run dist       # instalator Windows w dist/
```

Dodanie hurtowni:

1. Nowy plik `src/adapters/<id>.ts` zgodny z `StoreAdapter` (`src/core/adapter.ts`) i wpis w `src/adapters/index.ts`.
2. Zapis strony wyników i strony bez wyników:
   `npm run capture -- <id> "lcd iphone 13" tests/fixtures/<id>/lcd-iphone-13.html`
   (dla sklepu bez wtyczki zamiast `<id>` podaj adres bez `https://`).
3. Test `tests/adapters/<id>.test.ts` oparty o `adapterContract` z `tests/adapters/contract.ts`.

`npx electron . --smoke "lcd iphone 13" zrzut.png` (po `npm run build`) wykonuje wyszukanie w prawdziwym oknie,
wypisuje stany hurtowni i zapisuje zrzut ekranu.

Co wiadomo o poszczególnych sklepach: `docs/stores.md`. Projekt i plan: `docs/superpowers/`.
