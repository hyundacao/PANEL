# Pomiar porannego spisu: 30 listopada 2026

Jednorazowe okno: 06:00-08:00 Europe/Warsaw, czyli 05:00-07:00 UTC.
Warunek: nowa wersja musi byc na Vercel Production przed spisem. Localhost i Preview nic nie zapisuja.
Nie wymaga migracji, zmiennych srodowiskowych ani kluczy dla operatora. Po 08:00 nie mierzy nowych zapytan.

## Odczyt wieczorem

W SQL Editor w projekcie aplikacji wykonaj ponizszy **SELECT**. Nie jest to skrypt instalacyjny.
Wiersze z rodzajem RAZEM podsumowuja widok. Nie dodawaj ich drugi raz do pozycji szczegolowych.
MB sa dziesietne, jak na wykresie zuzycia. Brak wierszy oznacza brak zapisanej proby, nie zerowy transfer.

```sql
with samples as (
  select split_part(m.key, '/', 1) as widok, split_part(m.key, '/', 2) as rodzaj,
         (m.value->>'responses')::bigint as odpowiedzi,
         (m.value->>'bodyBytes')::bigint as bajty,
         (m.value->>'unknown')::bigint as bez_rozmiaru,
         (m.value->>'decoded')::bigint as zmierzone_po_rozpakowaniu,
         (m.value->>'decodedBytes')::bigint as rozpakowane
  from public.material_planning_state s
  cross join lateral jsonb_each(s.state) m
  where s.id like 'diag:egress:20261130:%' and s.updated_by = 'diag-egress'
)
select widok, coalesce(rodzaj, 'RAZEM') as rodzaj,
       sum(odpowiedzi) as odpowiedzi, round(sum(bajty)/1000000, 3) as znane_mb,
       sum(bez_rozmiaru) as odpowiedzi_bez_rozmiaru_sieciowego,
       sum(zmierzone_po_rozpakowaniu) as z_nich_zmierzono_po_rozpakowaniu,
       round(sum(rozpakowane)/1000000, 3) as mb_tylko_po_rozpakowaniu
from samples
group by grouping sets ((widok), (widok, rodzaj))
order by widok, grouping(rodzaj) desc, sum(bajty) desc;
```

## Interpretacja

- Widok pochodzi z danego zadania HTTP: jawnego widoku planu pracy, referera tej samej aplikacji lub oznaczenia synchronizacji przygotowania produkcji. Bez kontekstu widoku odczyt trafia do kategorii wspolnej/nieustalonej; rodzaj zapytania pozostaje widoczny. To opis ruchu, nie uprawnienie.
- Mierzone sa odpowiedzi Data API odbierane przez wspolny serwerowy klient Supabase. Nie obejmuje panelu Studio, innych aplikacji, Storage, klientow omijajacych ten transport ani narzutu protokolu. Nie jest licznikiem rozliczeniowym Supabase.
- Znane MB: rozmiar ciala wedlug Content-Length lub odebrane skompresowane fragmenty HTTP, kiedy transport Node je udostepnia. HEAD i odpowiedzi bez ciala: zero. Bez wiarygodnego rozmiaru sieciowego JSON jest liczony tylko podczas normalnego odczytu przez SDK i oznaczony osobno. Nie dodawaj rozpakowanych MB do znanych MB. Brak odpowiedzi (np. blad polaczenia) nie jest liczony.
- Nie tworzymy kopii odpowiedzi. Do bazy wracaja tylko zbiorcze liczniki po odpowiedzi aplikacji, bez nazw, adresow, parametrow, identyfikatorow zlecen czy tresci spisu. Kazda instancja ma wlasny losowy rekord o powyzszym prefiksie. Powtorzony zapis zastepuje jego sume, nie powiela jej. Dane diagnostyczne nie zastepuja main, workspace ani kartotek.
- Licznik laczy rownolegle zapisy i prosi o minimalna odpowiedz przy zapisie wlasnym. Nie zapisuje samych zapytan pomiarowych w wynikach. Awaria zapisu nie zatrzymuje pracy operatora. Ostrzezenie EGRESS_DIAGNOSTIC_INCOMPLETE w logach oznacza, ze pomiar mogl byc niepelny. Przerwana instancja moze nie utrwalic ostatniej porcji.
- Do wycofania wystarczy poprzednie wdrozenie aplikacji. Pomiar nie zmienia technologii, uprawnien czy danych spisu. Male rekordy diagnostyczne pozostaja do odczytu; nie ma automatycznego kasowania danych biznesowych.
