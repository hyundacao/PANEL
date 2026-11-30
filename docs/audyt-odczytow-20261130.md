# Audyt odczytow: 30.11.2026

Zakres: kod produkcyjny panelu, jego skrypty, dotychczasowe pomiary i testy lokalne.
Nie wykonywano nowych zapytan do logow Supabase ani pomiaru na firmowych rekordach.

| Obszar | Ustalenie | Dzialanie |
| --- | --- | --- |
| Log Query | 339,63 GB na pokazanym ekranie dotyczy skanow logow wszystkich projektow organizacji w cyklu, nie zapytan do tabel produkcyjnych. W kodzie i skryptach panelu nie znaleziono klienta analityki logow. Wczesniejsze analizy w Logs Explorer takze generowaly skany. Sam wykres nie identyfikuje autora ani zapytania. | Czytac gotowe sumy licznika w zwyklym SQL Editor; unikac szerokich i powtarzanych zapytan do Logs Explorer. Nie wylaczac logowania bezpieczenstwa. |
| Kartoteki spisu | Po uplywie 5 min nastepnym odczytem byly strony calego katalogu i rejestr. W pomiarze 06:00-08:00 sam spis otrzymal lacznie ok. 95 MB z kartotek i rejestru. | Sprawdzac istniejaca generacje SQL 12. Przy tej samej wersji wykorzystac posiadane dane; przy zmianie pobrac je od nowa. Pusta lista silosow, zadan mielenia lub zestawow paletowych nie potrzebuje nazw z katalogu. |
| Rejestr i blokady | Odczyty ograniczen pobieraly caly stan rejestru mimo braku zmian. | Sprawdzac generacje przy kazdym odczycie ograniczen. Wspoldzielic pelny odczyt tej samej wersji w instancji API. Zapis nadal niezaleznie sprawdza aktualne blokady. |
| Przygotowanie produkcji | Glowny widok planu sprawdza aktualnosc co 5 s; inne widoki co 60 s. Ukryty, juz zaladowany plan nie odpytuje serwera. Osobny panel zadan osobistych odpytywal nawet w tle co 30 s. | Zatrzymac odczyt zadan osobistych na ukrytej karcie; po powrocie odswiezyc. Nie nakladac rownoleglych odczytow. Nie wydluzac oczekiwania aktywnego operatora. |

Ograniczenia: pierwsze uzycie na nowej instancji serwera nadal wymaga danych. Gdy nie da sie
potwierdzic generacji, panel stosuje dotychczasowy pelny odczyt zamiast przedluzac waznosc starej
kopii. Nie zmieniano rankingu wynikow, rejestru biznesowego, autoryzacji ani zapisanych spisow.

Weryfikacja: kolejne pobrania 2101 pozycji przy niezmienionej generacji, zmiana wersji i blokad,
brak metadanych, puste listy, ukryta karta, powrot i jednoczesne sygnaly odswiezenia.
Do oceny produkcji uzyc [raportu dobowego](diagnostyka-transferu-20261201.md): znane bajty,
liczba pobran i odpowiedzi bez rozmiaru osobno. Porownywac te same godziny i podobna
aktywnosc. Nie przypisywac roznicy z rozliczeniem do konkretnego modulu bez pomiaru.
