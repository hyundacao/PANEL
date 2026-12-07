# SQL do wklejenia w Supabase

To jedyny bieżący katalog SQL. Każdy plik można wkleić i uruchomić **w całości**. Nie trzeba wybierać fragmentów ani uruchamiać dodatkowych narzędzi.

## Kolejność

### Kody materiałów dnia w planowaniu

Na działającej bazie uruchom tylko [15_kody_materialow_dnia.sql](15_kody_materialow_dnia.sql). Dodaje odczyt dla serwera, bez zmian danych, wyszukiwarki spisu i SQL 14. Bez funkcji planowanie nadal działa z poprzednim odczytem katalogu. Cofnięcie aplikacji nie wymaga zmiany bazy.

### Mniejszy transfer przy odczycie spisu

Na bazie z SQL 12 wykonaj tylko [14_odczyt_pozycji_spisu.sql](14_odczyt_pozycji_spisu.sql) i wdroz kod. Dodaje indeks do pomocniczej tabeli oraz funkcje odczytu tylko dla serwera. Bez aktualnej projekcji lub SQL 14 kod nadal odczyta katalog dotychczasowa metoda. Nie zmienia danych spisu, regul wyszukiwania ani SQL 13 przy zapisie. Cofniecie aplikacji nie wymaga usuwania indeksu.

### Mniejszy Transfer Przy Zapisie Spisu (25.11.2026)

Na dzialajacej bazie uruchom tylko nowy plik **[13_weryfikacja_kartotek_spisu.sql](13_weryfikacja_kartotek_spisu.sql)**, nastepnie wdroz nowy kod. Wymaga tabeli z 07. Tworzy odczyt dostepny tylko dla serwera; nie zapisuje danych i nie zmienia SQL 12, podpowiedzi ani blokad.

Serwer weryfikuje wersje rejestru przy kazdym zapisie. Baza przesyla pelny rejestr tylko przy braku lokalnej kopii lub po jego zmianie, w tym po bezposredniej aktualizacji w bazie. Stary kod nadal dziala po dodaniu funkcji. Bez 13 nowy kod zachowuje poprzednia weryfikacje z pelnym odczytem. Cofniecie aplikacji nie wymaga cofania SQL ani przywracania danych.

### Przyspieszenie Wyszukiwania Kartotek (17.11.2026)

Na dzialajacej bazie z plikami 04 i 07 uruchom caly **[12_wyszukiwanie_kartotek.sql](12_wyszukiwanie_kartotek.sql)**, a nastepnie wdroz kod aplikacji.
Plik tworzy tylko pochodny katalog wyszukiwania, funkcje dostepne dla serwera i triggery wykrywajace zmiany kartotek/rejestru. Nie zmienia spisow, stanow, ilosci, indeksow zrodlowych, technologii ani raportow. Mozna go uruchomic ponownie.

Pierwsze wyszukanie po instalacji korzysta z dotychczasowej sciezki i zleca przygotowanie katalogu po odpowiedzi. Nie czeka na pelna przebudowe podczas pisania. Gotowy katalog zwraca tylko dopasowanych kandydatow. Po imporcie kartotek lub aktualizacji nazw ERP przygotowanie odbywa sie przy zapisie. Restart serwera nie usuwa przygotowanego katalogu. Zmiana danych bezposrednio w bazie uniewaznia go; kolejny odczyt korzysta ze starej sciezki i zleca odtworzenie w tle. Sortowanie i dopasowanie obu indeksow pozostaje w dotychczasowej funkcji aplikacji; spisane pozycje sa uwzgledniane przed limitem wynikow.

Poprawka pliku 12: usuwanie pochodnych wierszy zawiera jawny warunek `WHERE ordinal > 0`, zgodny z ochrona Supabase przed DELETE bez WHERE. Jesli pierwsza wersja 12 zostala juz wykonana, uruchom ponownie caly poprawiony plik 12, a nastepnie wdroz aktualizacje kodu. Nie trzeba powtarzac plikow 01-11. Dotychczasowy gotowy katalog i dane zrodlowe zostaja zachowane. Poprzednia wersja mogla zwracac `DELETE requires a WHERE clause` przy przygotowaniu katalogu; nie zmienialo to stanow ani spisow.

Bez pliku 12 albo przy awarii przygotowania aplikacja uzywa starszej sciezki wyszukiwania; nie podaje nieaktualnego katalogu jako aktualnego. Nie oznacza to jednak uzyskania przyspieszenia bez migracji. Wycofanie kodu nie wymaga usuwania tych tabel. Przed migracja zachowaj odtwarzalna kopie bazy, tak jak przy pozostalych aktualizacjach.

### Indeks 1 I Indeks 2 (30.10.2026)

Po zainstalowanych plikach 04 i 10 uruchom **[11_indeksy_kartotek.sql](11_indeksy_kartotek.sql)**.
Dodaje osobne pole indeksu 2 w kartotekach i stanach ERP oraz funkcje zapisu dostępne wyłącznie dla serwera.
Nie usuwa ani nie scala kartotek, nie zmienia nazw, ilości, technologii ani dotychczasowych indeksów.
Nie uzupełnia indeksu 2 na podstawie końcówki indeksu 1 lub podobnej nazwy.

Import rozpoznaje kolumny `Indeks` / `Indeks 1` i `Indeks 2`, niezależnie od kolejności i formatu numerów.
Kolumna `Kod` nie jest traktowana jako indeks 2. Dotychczasowe pliki z jednym indeksem nadal działają i nie kasują zapisanego indeksu 2 w kartotece.
Bez pliku 11 import z dwiema kolumnami zostanie odrzucony przed zmianą stanów; import z jedną kolumną pozostaje zgodny ze starym schematem.
Brakujących par starych kartotek nie należy odtwarzać po samej nazwie. Potrzebny jest eksport ERP z obiema kolumnami lub potwierdzone przypisania.

### Aktualizacja zabezpieczeń 27.10.2026

Na działającej bazie z modułami 01–09 uruchom dodatkowo **[10_zabezpieczenia.sql](10_zabezpieczenia.sql)**, a dopiero potem wdrażaj kod aktualizacji bezpieczeństwa. Nie uruchamiaj ponownie starych instalatorów i nie usuwaj danych.

Plik 10 dodaje atomowy import stanów ERP, wspólny limit prób logowania i unieważnianie sesji przy zmianie hasła. Nie zmienia istniejących haseł ani stanów. Bez niego nowy backend celowo odmówi logowania/importu zamiast użyć niezabezpieczonej ścieżki. Najpierw zachowaj odtwarzalną kopię bazy. Testy migracji na izolowanym PostgreSQL obejmują ponowne uruchomienie i wycofanie błędnego importu.

Po wyniku `OK` z pliku 10 można wdrożyć aktualizację aplikacji. Plik jest zgodny z poprzednim kodem; samo jego uruchomienie nie wylogowuje użytkowników. Przy wycofaniu kodu nie usuwaj tabeli limitów ani funkcji z tego pliku.

Zgodnie z decyzją właściciela reset nadal ustawia dotychczasowe hasło domyślne. Po resecie użytkownik ma 24 godziny na jego zmianę; do tej chwili API nie udostępnia danych modułów. Nowe własne hasło wymaga co najmniej 12 znaków i maksymalnie 72 bajtów. Zmiana hasła wymaga ponownego logowania. Wspólne hasło resetu nadal wiąże się z ryzykiem przejęcia konta przed zmianą hasła przez właściciela.

Weryfikacja kodu 27.10.2026: 892/892 testów, TypeScript i kompilacja produkcyjna zakończone powodzeniem. Test HTTP potwierdził odmowę odczytu/zapisu raportu bez logowania oraz blokadę zapisu z obcego origin. Audyt npm zależności produkcyjnych: 0 zgłoszonych podatności. Linter nadal zgłasza 51 istniejących błędów, bez nowych diagnostyk względem poprzedniego kodu przy tej samej wersji narzędzia. Nie wykonano tej migracji ani wdrożenia na produkcji podczas przygotowania aktualizacji. Polityki działającej bazy, kopie zapasowe i MFA kont hostingowych wymagają osobnej weryfikacji administracyjnej.

### Instalacja podstawowych modułów

1. [Konta i uprawnienia](01_konta_i_uprawnienia.sql)
2. [Magazyn przemiałów](02_magazyn_przemialow.sql)
3. [Przesunięcia ERP](03_przesuniecia_erp.sql)
4. [Spis rzeczywisty i stany ERP](04_spis_rzeczywisty_i_stany_erp.sql)
5. [Farby i taśmy](05_farby_i_tasmy.sql)
6. [Przygotowanie produkcji](06_przygotowanie_produkcji.sql)
7. [Planowanie zapotrzebowania](07_planowanie_zapotrzebowania.sql)
8. [Raporty](08_raporty.sql)
9. [Powiadomienia](09_powiadomienia.sql)

W SQL Editor utwórz po jednej zakładce o powyższej nazwie. Wklej cały odpowiadający jej plik, wybierz **Save**, następnie **Run**. Przy instalacji podstawowej uruchamiaj po kolei 01–09, a następnie aktualizacje 10 i 11 opisane powyżej. Na końcu każdego pliku pojawia się nazwa modułu i wynik `OK`.

Po udanym uruchomieniu nowych plików możesz usunąć **stare zapisane zapytania z SQL Editor**. Nie usuwaj tabel, funkcji, polityk ani danych w innych częściach Supabase. Usunięcie zakładki nie cofa wcześniej wykonanych zmian w bazie.

## Co Zostaje Bez Zmian

Istniejące tabele, indeksy, ograniczenia, polityki RLS, uprawnienia i funkcje są zachowywane. Pliki nie nadpisują kont, grup, nazw magazynów, ustawień Bakomy/Lakierni, ilości, lokalizacji, planów ani raportów. Nie powtarzają dawnych przeliczeń magazynów, przenoszenia lokalizacji, wstawiania danych startowych ani usuwania starych tabel.

Jeżeli obiekt istnieje, jego definicja nie jest zastępowana starszą wersją. Jeżeli go brakuje, plik zawiera jego definicję do utworzenia. To zestaw dla obecnej aplikacji, nie reset bazy i nie instalator przykładowych danych lub pierwszego administratora.

## Jedna Uzgodniona Zmiana

Plik **05 – Farby i taśmy** dodatkowo instaluje wcześniej zamówioną archiwizację porównań ERP: dwie kolumny, funkcje, indeksy i zabezpieczenia zapisu. Nie zmienia istniejących pomiarów i nie wykonuje czyszczenia danych podczas `Run`.

Po instalacji kod aplikacji może zapisywać trwałe porównania spisów oraz usuwać ogólne stany ERP starsze niż 90 dni według dotychczas przygotowanej logiki. Dni z otwartym lub jeszcze niezarchiwizowanym spisem są chronione. Wykresy raportu prac i historia przygotowania produkcji nie są objęte tym czyszczeniem.

## Sprawdzenie I Kopia

Weryfikacja z 18.10.2026: odczyt schematu API działającej bazy (48 tabel i 9 funkcji RPC), porównanie kolumn i argumentów oraz testy na osobnej bazie PostgreSQL/PGlite. Testy obejmują dwukrotne uruchomienie całego zestawu, zachowanie danych i zabezpieczeń, archiwizację oraz wycofanie nieudanej transakcji. Szczegóły: [raport weryfikacji](../docs/WERYFIKACJA_SQL_2026-10-18.md).

Nie wykonywano migracji na działającej bazie podczas przygotowywania plików. Odczyt API nie udostępnia treści funkcji i polityk RLS; dlatego istniejące definicje są celowo pomijane, a nie zgadywane i nadpisywane.

Każdy plik działa w jednej transakcji. W razie błędu jego zmiany nie zostają zatwierdzone. Limit oczekiwania na blokadę wynosi 5 sekund, aby nie zatrzymywać na długo bieżącej pracy aplikacji. Wynik błędu nie oznacza udanej instalacji.

Jedyna kopia dawnych plików oraz wszystkich sześciu dostarczonych zakładek: [archiwum ZIP](../docs/archiwum-sql-przed-porzadkowaniem.zip). Sumy kontrolne zawartości są sprawdzane w testach. Archiwum służy do odtworzenia źródeł, nie do ponownego uruchamiania dawnych pełnych instalacji.

## Dalsze Zmiany Dla Programisty

Oznaczenia `SQL_SOURCE_BEGIN`/`SQL_SOURCE_END` identyfikują bieżące sekcje testów, nie kopie historycznych migracji. Przyszła zmiana istniejącej kolumny lub funkcji wymaga jawnej, przetestowanej aktualizacji w odpowiednim pliku. Zmiana definicji wewnątrz bloku „utwórz, jeśli brak” nie aktualizuje już istniejącego obiektu.
