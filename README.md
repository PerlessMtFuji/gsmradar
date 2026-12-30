# GSMRadar

Jedno wyszukanie części w kilku hurtowniach GSM naraz, z cenami takimi, jakie widzisz po zalogowaniu.

Wbudowane hurtownie: mar-cell.pl, gsmok.pl, magboss.pl, mobilesentrix.eu, mobileparts.shop, ccsonline.biz.pl. Do tego możesz dodać własne.

Wspierane, sprawdzone bez logowania (18): a-parts.shop, arm-tel.sklep2.pl, el-telgsm.pl, elgar.pl, fonparts.pl, gsm-club.pl, gsmforyou.pl, ishoptor.pl, lcdpartner.com, mobilepart.pl, novotelecom.pl, parts-store.pl, parts4phones.eu, serwistelefonow.com.pl, techpolis.pl, telehurt.pl, telesalon.pl, tkom.pl.

## Instalacja

Pobierz `GSMRadar-Setup-….exe` z [wydań na GitHubie](https://github.com/PerlessMtFuji/gsmradar/releases) i uruchom.
Repozytorium jest teraz prywatne, więc wydania widzi tylko osoba, która ma do niego dostęp.

Instalator nie ma płatnego podpisu Windows i nie będzie go miał, więc Windows pokaże okno „System Windows ochronił ten komputer”. Kliknij **Więcej informacji**,
a potem **Uruchom mimo to**. To ostrzeżenie nie sprawdza, skąd masz plik, więc uruchamiaj tylko instalator pobrany ze strony
wydań. Możesz porównać jego sumę SHA-256 (`Get-FileHash plik.exe` w PowerShellu) z tą, którą GitHub pokazuje przy pliku. Program instaluje się tylko dla Twojego konta i nie wymaga uprawnień administratora.

### Aktualizacje

Program sam sprawdza po starcie i co 4 godziny, czy jest nowsza wersja. Dopóki repozytorium jest prywatne, nie może tego
sprawdzić, więc nowe wersje instaluje się ręcznie.

Program sam pobiera i instaluje tylko aktualizację podpisaną kluczem wydawcy. Klucz publiczny jest wbudowany w program:

- **Program ma klucz.** Nowa wersja pobiera się w tle, a gdy jest gotowa, nad wynikami pojawia się pasek z przyciskiem
  **Uruchom ponownie**. Bez klikania zainstaluje się przy zamknięciu programu. Program nigdy nie uruchamia się ponownie sam,
  a ustawienia i logowania do hurtowni zostają.
- **Podpis się nie zgadza.** Program nie instaluje tej wersji i ostrzega o niej. Nie pobieraj jej wtedy ręcznie.
- **Program nie ma klucza** (własna kompilacja z pustą listą kluczy). Mówi tylko, że jest nowa wersja, i otwiera stronę wydania.

W ustawieniach, w dziale **Program**, widać numer wersji i jest przycisk **Sprawdź aktualizacje**.

### Odinstalowanie

Program zapyta, czy usunąć też jego dane: logowania do hurtowni, dodane hurtownie i ustawienia. **Nie** zostawia je na
wypadek ponownej instalacji. Zapisy diagnostyczne w `Dokumenty\GSMRadar` zostają zawsze — usuń je sam, jeśli ich nie potrzebujesz.

## Używanie

1. Przy pierwszym uruchomieniu zaznacz swoje hurtownie na arkuszu „Wybierz swoje hurtownie” i kliknij **Gotowe**. Nic nie jest zaznaczone z góry, a na początek nie musisz się nigdzie logować. Pod nazwą widać wyjątki: „ceny tylko po zalogowaniu” i ceny w obcej walucie. Wybór zmienisz później przyciskiem **Hurtownie i ustawienia**.
2. Wpisz frazę (np. `lcd iphone 13`) i naciśnij Enter. Przed pierwszym szukaniem możesz też kliknąć jeden z dwóch przykładów pod polem.
3. Wyniki ze wszystkich wybranych hurtowni pojawiają się na jednej liście, od najtańszych. Kolumna „Twoje hurtownie” pokazuje stan każdej hurtowni — najpierw te, które coś znalazły.
4. Kliknięcie wiersza otwiera stronę produktu w Twojej domyślnej przeglądarce — tam, gdzie zwykle jesteś zalogowany i kupujesz. Wyłączysz to w ustawieniach ⚙, w dziale **Ceny i wyniki** („Otwieraj oferty w mojej przeglądarce”); oferta otwiera się wtedy w oknie hurtowni w programie. Adres dla przeglądarki nie zawiera znanych parametrów sesji, a gdy sklep trzyma sesję w samej ścieżce adresu, oferta otworzy się w oknie hurtowni.
5. Kliknięcie hurtowni w kolumnie „Twoje hurtownie” zostawia na liście tylko jej oferty; ponowne kliknięcie albo „pokaż wszystkie” nad listą przywraca resztę. Przycisk „otwórz” obok nazwy otwiera okno hurtowni w programie.

Oferty są podzielone na **Oryginały**, **Zamienniki** i **Używane**. Oryginałem jest oferta, która mówi to w tytule (oryginał, OEM, genuine, service pack, numer części producenta); tytuł bez takiego słowa to zamiennik.

Dostępność jest sprowadzona do pięciu stanów: **Dostępne**, **Ostatnie sztuki**, termin w ramce (np. **Za 2–3 dni**, **Na zamówienie**), **Brak** i **—** (sklep nie podaje). Liczba sztuk stoi obok, gdy sklep ją pokazuje, a dokładne słowa sklepu widać po najechaniu myszką.

**Tylko pasujące** ukrywa wyniki, które nie zawierają wszystkich słów frazy (z synonimami: `lcd` = `wyświetlacz` = `ekran`…)
albo dotyczą innego wariantu modelu (`iphone 13` nie pokaże `13 Pro Max`, `s23 usb` nie pokaże `S23 Ultra`). Pod listą widać, ile wyników ukryto.
„Pokaż” przy tej liczbie wyłącza przełącznik do następnego wyszukiwania. `usb` w frazie znaczy złącze ładowania, jakkolwiek sklep je nazwie.
Filtr zna też kody modeli z tytułu: oferta z samym `SM-S911B` pasuje do `s23`, a z `SM-S916B` już nie. „5G”, „4G” i „LTE” liczą się jako osobny wariant tylko tam, gdzie baza zna telefon z takim sufiksem i bez niego (`s22 5G` pasuje do `s22`, `a14 5G` nie pasuje do `a14`). Kody są głównie Samsunga; dla modelu, którego baza nie zna, filtr działa jak dawniej.

**Tylko dostępne** ukrywa oferty, które sklep oznacza jako niedostępne; te bez podanego stanu i na zamówienie zostają.
Gdy ten filtr jest wyłączony, w każdej grupie najpierw stoją oferty dostępne, a niedostępne na końcu.
W ustawieniach można wyłączyć całe filtrowanie („Nie filtruj wyników” w dziale **Ceny i wyniki**), a w dziale **Synonimy** same synonimy albo rozróżnianie wariantów modelu.

Program pamięta między uruchomieniami sortowanie, przełączniki **Tylko pasujące** i **Tylko dostępne**, widok, wielkość wyników oraz
rozmiar i położenie okna. Kolor, zakres ceny i tekst w wynikach dotyczą jednego wyszukiwania i przy następnym są puste.

Ceny w złotówkach są przeliczane do jednego trybu (netto albo brutto, do wyboru w ustawieniach ⚙, w dziale **Ceny i wyniki**), żeby dało się je porównać.
Cena ze znakiem `≈` została przeliczona; oryginał ze sklepu widać po najechaniu myszką.
Pomarańczowy pasek po lewej ma najtańsza oferta w sekcji, a przy równych cenach każda z nich.
Ceny w euro i ceny, których nie dało się pewnie odczytać, są w osobnych grupach pod listą.

Sklepy zagraniczne (mobilesentrix, mobileparts) szukają po angielsku — dla nich lepiej działa `display iphone 13` niż `wyświetlacz`.

## Logowanie do hurtowni

Po pierwszym szukaniu pojawia się karta **Zobacz swoje ceny** z hurtowniami, które pokazały ceny dla gościa albo proszą o zalogowanie. Kliknij przy hurtowni **Zaloguj**: otworzy się jej okno na stronie logowania (Mobileparts otwiera stronę główną, tam kliknij „Zaloguj się” u góry). Zaloguj się jak w zwykłej przeglądarce i wyszukaj jeszcze raz. Hurtownia znika z karty, gdy wyniki potwierdzą zalogowanie.

Karta wraca przy kolejnych szukaniach, także po ponownym uruchomieniu, dopóki nie klikniesz **Nie teraz** (albo **Schowaj**). Wtedy znika na stałe, a o logowaniu przypomina już tylko czerwona ramka nad listą hurtowni. Karta kończy się też sama: gdy wszystkie wybrane hurtownie odpowiedzą, co najmniej jedna da wyniki, żadna nie czeka na zalogowanie i w każdej program umie sprawdzić logowanie.

Gdy karty już nie ma albo program nie umie sprawdzić logowania w danej hurtowni, kliknij „otwórz” przy hurtowni w kolumnie „Twoje hurtownie”, zaloguj się w jej oknie i wyszukaj jeszcze raz. Menu okna każdej hurtowni ma też pozycję **Strona logowania**; w 17 wspieranych i w Mobileparts otwiera ona stronę główną, bo program nie zna tam osobnego adresu logowania.

Tytuł okna hurtowni zaczyna się od adresu otwartej strony. Nie mówi jednak, skąd pochodzi każdy formularz i ramka na niej. Gdy strona chce przejść do innej witryny, program najpierw pyta. Na stronie zewnętrznego logowania, na którą pozwolisz, program niczego nie wyszukuje i nie czyta wyników; jeśli szukanie tam utknie, hurtownia pokaże stan `zaloguj`.

Program nie zna Twoich haseł — pamięta tylko sesję, tak jak przeglądarka. Logowanie w programie jest potrzebne tylko po to, żeby lista pokazywała Twoje ceny; kupować możesz w swojej przeglądarce. Wylogujesz się w ustawieniach, w dziale **Hurtownie i wysyłka**: kliknij przy hurtowni **Więcej** i **Wyloguj** albo pod listą **Wyloguj ze wszystkich**. To samo robi **Wyczyść sesję** w menu okna hurtowni. Samo odznaczenie hurtowni nie wylogowuje.

Ciasteczka, w których sklepy zwykle trzymają sesję, są na dysku zaszyfrowane kluczem Twojego konta Windows, więc skopiowane na inny komputer są bezużyteczne. Wyjątkiem mogą być nieliczne nietypowe ciasteczka z wersji 1.0.1 i starszych, których nie da się zapisać ponownie bez zmian. Inne dane zapisane przez stronę sklepu (np. local storage) nie są szyfrowane. Samych stron i obrazków program nie przechowuje na dysku, a te z wersji 1.0.2 i starszych usuwa przy starcie. Nic z tego nie chroni przed złośliwym programem uruchomionym na Twoim koncie.

Nie instaluj wersji 1.0.1 ani starszej na nowszą: starsze nie umieją odczytać zaszyfrowanych ciasteczek i kasują je, czyli wylogowują ze wszystkich hurtowni.

Stany na pasku: `zaloguj` (sesja wygasła), `wymaga weryfikacji` (sklep pokazał captchę — kliknij i rozwiąż ją w oknie),
`przekroczono czas` (wyniki nie przyszły w wyznaczonym czasie), `błąd: hurtownia nie odpowiedziała` (zapytanie o wyniki się nie udało — wyszukaj jeszcze raz),
`błąd: nie rozpoznano strony` (sklep zmienił wygląd, wtyczka wymaga poprawki).

## Jak dodać własną hurtownię

1. Otwórz Ustawienia ⚙ i w dziale **Hurtownie i wysyłka** kliknij **Dodaj hurtownię**.
2. Wklej adres hurtowni (musi zaczynać się od `https`). Po lewej pojawi się jej prawdziwa strona, po prawej wąski panel programu z pytaniami.
3. Zaloguj się po lewej, tak jak zwykle. Jeśli hurtownia nie wymaga logowania, kliknij to w panelu.
4. Wpisz w panelu popularną część, np. baterię, i kliknij po lewej pole wyszukiwania. Program sam wyszuka tę część. Gdy zobaczysz listę wyników, kliknij **Widzę wyniki**.
5. Program zaznaczy pierwszy produkt, jego nazwę i cenę. Jeśli się zgadza, kliknij **Tak**. Jeśli nie, kliknij **Nie**, wybierz, co jest złe, i wskaż właściwe miejsce kliknięciem po lewej.
6. Odpowiedz, czy cena na stronie jest już z VAT (brutto), czy bez (netto). Możesz też odpowiedzieć **Nie wiem** — ceny tej hurtowni będą wtedy pokazywane osobno, bez przeliczania. Jeśli sklep sam podpisuje cenę, program tylko to potwierdzi.
7. Wyszukaj drugą część. Program sprawdzi, czy odczytuje ją tak samo dobrze.
8. Na koniec zobaczysz podsumowanie. Kliknij **Dodaj hurtownię**. Przycisk **Przerwij dodawanie** jest w każdym kroku — nic wtedy nie zostaje zapisane. Jeśli program zamknie się w trakcie, przy następnym uruchomieniu usunie niedokończone logowanie tej hurtowni.

Dodaną hurtownię znajdziesz w Ustawieniach, w tym samym dziale. Pod **Więcej** są przy niej przyciski:
- **Naucz od nowa** — gdy sklep zmienił wygląd i ceny źle się czytają. Logowanie zostaje.
- **Usuń** — usuwa hurtownię razem z logowaniem.

Co znaczą napisy:
- **własna** — hurtownia dodana przez Ciebie, nie jedna z sześciu wbudowanych.
- **logowanie niesprawdzane** — program nie umie sprawdzić, czy jesteś zalogowany. Ceny mogą być gościnne, więc sprawdź to sam w oknie hurtowni.
- **odczyt cen niepewny — naucz od nowa** — ceny przestały wyglądać wiarygodnie. Kliknij **Naucz od nowa**.
- **nic nie znaleziono albo strona się zmieniła** — sklep nie pokazał wyników. Jeśli fraza na pewno ma wyniki, naucz hurtownię od nowa.

### Ograniczenia

- Program czyta ceny tak, jak Ty je potwierdzisz. Pilnuje, żeby odczyt był spójny, ale nie sprawdzi, czy to prawda.
- Gdy sklep zmieni wygląd, odczyt się psuje. Program to pokaże przy nazwie hurtowni. Nie zauważy jednak, gdy sklep w tym samym miejscu zacznie pokazywać inną cenę (np. bez VAT zamiast z VAT).
- Niektórych hurtowni nie da się dodać: mają nietypową budowę, wyniki bez powtarzalnych kart albo cenę widoczną dopiero na stronie produktu. Kreator powie to wprost.
- Każda dodana hurtownia to jedno ukryte okno więcej przy każdym szukaniu. Przy kilkunastu hurtowniach wyszukiwanie będzie wolniejsze. Limitu w tej wersji nie ma.

## Co program wysyła

**Do hurtowni** — to, co przeglądarka: wpisaną frazę i sesję logowania, tylko do hurtowni, które wybrałeś.

**Licznik użycia** — żeby autor wiedział, ile osób używa programu. Gdy zaczyna się nowy dzień, tydzień albo miesiąc, włączony
program wysyła dokładnie to, z tymi okresami, które właśnie się zaczęły:

```
{"periods":["day","week","month"]}
```

Nie ma w tym identyfikatora, wersji programu, systemu, fraz, hurtowni ani cen. Serwer dodaje 1 do licznika dnia, tygodnia
i miesiąca; nie da się z niego odczytać, kto to był ani czy to ta sama osoba co wczoraj. Program mówi o liczniku przy pierwszym uruchomieniu
i nic nie wysyła, zanim tego nie pokaże. Wyłączysz go przyciskiem **Nie wysyłaj** albo w ustawieniach, w dziale **Program**
(„Wysyłaj anonimową informację, że program jest używany”). Kod serwera jest w `licznik/`.

**Sprawdzanie aktualizacji** — pyta GitHuba o najnowsze wydanie. Identyfikator, który używana do tego biblioteka zwykle losuje
dla każdej instalacji, jest zastąpiony samymi zerami.

**Zgłoszenie błędu** — tylko wtedy, gdy sam klikniesz **Wyślij**: opis, kontakt, jeśli go podasz, wersję programu i, jeśli to
zaznaczysz, ostatni zapis diagnostyczny. Serwer dopisuje dzień i przechowuje zgłoszenie, dopóki autor go nie usunie.

GitHub i Cloudflare (tam trafiają zgłoszenia i tam działa licznik) technicznie widzą adres IP, z którego przychodzi połączenie, jak
każda strona w internecie. Ani licznik, ani zgłoszenia go nie zapisują.

## Gdy hurtownia przestaje działać

W oknie hurtowni wyszukaj cokolwiek ręcznie i wybierz **Zapisz stronę do diagnostyki**.
Plik trafia do `Dokumenty\GSMRadar\diagnostyka` — na jego podstawie poprawia się wtyczkę.
Zapis to opis budowy strony, bez jej treści, ale nazwy z kodu strony mogą zawierać np. Twoje nazwisko. Przed zapisem możesz
obejrzeć go w całości (**Pokaż całość**) albo zapisać bez tych nazw (**Zapisz bez nazw**). Wersje do 1.0.2 zapisywały całe strony,
z cenami i danymi konta; jeśli takie pliki zostały, program zapyta po starcie, czy je usunąć.

Potem zgłoś błąd, jak opisano niżej, i zaznacz dołączenie tego zapisu. Nie udostępniaj zapisów publicznie.

## Zgłaszanie błędów

W ustawieniach, w dziale **Program**, kliknij **Zgłoś błąd**, napisz, co się stało, i kliknij **Wyślij**. Nie potrzebujesz do tego
żadnego konta. Zgłoszenie dostaje tylko autor programu. Jeśli chcesz odpowiedzi, podaj e-mail.

## Dla programisty

```
npm ci             # dokładnie te wersje paczek, które są w package-lock.json
npm run dev        # uruchom z podglądem zmian
npm test           # testy
npm run dist       # instalator Windows w dist/; odmówi, gdy paczki nie zgadzają się z package-lock.json
```

Program uruchomiony z projektu ma osobny profil `%APPDATA%\gsmradar-dev` z własnymi logowaniami i ustawieniami. Nie kieruj go
na profil zainstalowanego programu (`gsmradar`): Electron z projektu nie szyfruje ciasteczek i skasowałby wszystkie zaszyfrowane.
Z tego samego powodu nie wyłączaj `enableCookieEncryption` w `package.json` — aktualizacja wylogowałaby wszystkich użytkowników.

### Wydanie nowej wersji

`npm run dist` buduje instalator tylko u Ciebie. Wydanie dla użytkowników:

0. Tylko raz: `npm run klucz` tworzy klucz do podpisywania aktualizacji (Ed25519, za darmo). Klucz prywatny, zabezpieczony
   hasłem, trafia do `%USERPROFILE%\.gsmradar\klucz-wydan.pem`, a klucz publiczny wypisany na ekranie dopisz do
   `src/main/updateKeys.ts`. Zrób kopię klucza prywatnego poza komputerem. Warto od razu utworzyć drugi, zapasowy:
   `npm run klucz -- D:\gdzies\zapasowy.pem`. Kto zgubi wszystkie klucze, nie wyda już aktualizacji, którą przyjmą
   zainstalowane programy. Inny plik klucza wskazuje zmienna `GSMRADAR_KEY`. Klucz publiczny z istniejącego pliku
   pokaże jeszcze raz `npm run klucz:publiczny -- <plik>`.
1. Podnieś `version` w `package.json` (postać `1.2.3`) i zacommituj wszystko.
2. Oznacz ten commit i wypchnij go razem z tagiem: `git tag v1.2.3`, `git push origin HEAD v1.2.3`.
3. `npm run release` — sprawdza adres licznika, klucz, niezacommitowane zmiany, wersję i tag, instaluje paczki od nowa
   (`npm ci`), uruchamia kontrolę typów, audyt npm, testy i próby na Electronie, buduje, pyta o hasło klucza i podpisuje. Potem
   sprawdza podpis, przełączniki i wersję Electrona w gotowym programie i wysyła na GitHuba jeden **szkic** wydania z plikami `.exe`, `.exe.blockmap` i `latest.yml`. Potrzebuje programu `gh` z zalogowanym kontem.
4. Obejrzyj szkic na GitHubie i kliknij **Publish release**. Dopiero wtedy programy użytkowników zobaczą nową wersję.

Nie zmieniaj `name` ani `appId` w `package.json`: od nich zależy folder z ustawieniami i logowaniami użytkowników.
Wersja 1.0.2 i starsze nie sprawdzają podpisu, więc przy przejściu z nich bezpieczeństwo zależy od konta na GitHubie — włącz
w nim logowanie dwuskładnikowe. Aktualizacje działają tylko wtedy, gdy wydania są publiczne; nigdy nie wbudowuj w program tokenu GitHuba.

Ile osób używa programu: `npm run licznik`. Zgłoszenia błędów: `npm run zgloszenia` (opis obu w `licznik/README.md`).

### Dodanie hurtowni

1. Nowy plik `src/adapters/<id>.ts` zgodny z `StoreAdapter` (`src/core/adapter.ts`) i wpis w `src/adapters/index.ts`.
2. Zapis strony wyników i strony bez wyników:
   `npm run capture -- <id> "lcd iphone 13" tests/fixtures/<id>/lcd-iphone-13.html`
   (dla sklepu bez wtyczki zamiast `<id>` podaj adres bez `https://`).
3. Test `tests/adapters/<id>.test.ts` oparty o `adapterContract` z `tests/adapters/contract.ts`.

Hurtownia wspierana (przepis dołączony do programu) — automat:

```
npm run onboard -- sklep1.pl sklep2.pl   # adresy bez https://
npm run onboard -- --check               # sprawdza zapisane przepisy, nic nie zapisuje poza raportem
```

Automat odwiedza każdy sklep po kolei jako gość, w tymczasowym profilu (nie widzi Twoich hurtowni, ustawień
ani logowań; może działać obok uruchomionego programu): strona główna, 4 frazy (i do dwóch fraz zapasowych, po
jednej na język, gdy druga fraza danego języka nie znajduje pasującego produktu), fraza bez sensu, strona dostawy.
Zapisuje `src/stores/supported/<host>.json`, `tests/fixtures/supported/<host>/` (strona wyników, strona bez
wyników, oczekiwane produkty) oraz sekcję w `onboarding/report.md`; pełne zrzuty stron trafiają do
`onboarding/pages/<host>/` (poza gitem). Przed commitem porównaj 3 produkty i wysyłkę z raportu z prawdziwym
sklepem. Kod wyjścia 0, gdy każdy sklep dał przepis (przy `--check`: brak różnic).

`--check` nie był jeszcze uruchomiony na sklepach. Wysyłkę wpisaną ręcznie do przepisu zgłosi jako różnicę (automat
odczytuje ją inaczej), a sklep dodany na frazie zapasowej może dać za mało kart dla stałej drugiej frazy — kod
wyjścia 1 nie musi więc znaczyć, że sklep się zmienił.

Raport i zrzuty: `onboarding/report.md` (co automat odczytał i jakie problemy zgłosił) oraz `onboarding/pages/<host>/`
(poza gitem).

`onboarding/hints.json` — podpowiedzi dla pojedynczych sklepów, gdy automat sam czegoś nie ustali: wzór wyszukiwania
(`search`, z `{query}`) albo tryb VAT (`vat`: `netto`/`brutto`, używany tylko gdy cena na liście nie ma etykiety).
Każdy wpis wymaga `note` z dowodem (cytat z regulaminu i adres strony); wpis bez notatki odrzuca automat, a podpowiedź
VAT sprzeczna z etykietą na stronie blokuje przepis.

Przepis wchodzi do repozytorium dopiero po porównaniu z prawdziwym sklepem: 3 pierwsze produkty (tytuł, cena,
dostępność), produkt niedostępny, jeśli sklep go oznacza, i warunki dostawy.

`npx electron . --smoke "lcd iphone 13" zrzut.png` (po `npm run build`) wykonuje wyszukanie w prawdziwym oknie,
wypisuje stany hurtowni i zapisuje zrzut ekranu.

### Baza modeli telefonów

Baza modeli telefonów (`resources/phones.json`, pary nazwa + kody modeli) to odchudzona kopia zewnętrznej bazy
`phones_full_data.json`. Program jej nie pobiera ani nie czyta źródła; robi to tylko skrypt aktualizacji:

```
npm run update-phones                    # źródło: F:\Szklodo\data\phones_full_data.json
npm run update-phones -- sciezka.json    # inne źródło
```

Skrypt wypisuje liczbę wpisów, liczbę wpisów z kodami oraz liczbę nazw dodanych i usuniętych względem poprzedniego pliku. Przy
błędzie (brak pliku, zły kształt) kończy się kodem 1 i nie zmienia `resources/phones.json`. Po aktualizacji obejrzyj
`git diff resources/phones.json`, uruchom `npm test` i zacommituj plik.

## Licencja

Kod jest na licencji [PolyForm Shield 1.0.0](LICENSE.md). Wolno go używać, także w pracy serwisu, zmieniać
i przekazywać dalej. Nie wolno wydawać z niego programu, który konkuruje z tym, nawet za darmo. To nie jest licencja open source.
