# Pomiar transferu: 1 grudnia 2026 (Europe/Warsaw)

Okno produkcyjne: [01.12 00:00, 02.12 00:00) CET, czyli [30.11 23:00, 01.12 23:00) UTC.
Wdrozyc przed poczatkiem; pozniejsze wdrozenie nie odtworzy wczesniejszego ruchu.
Nie wykonuj migracji SQL. Licznik sam przestaje przyjmowac nowe wywolania po ostatniej godzinie.
Poprzedni pomiar 30.11 pozostaje osobno. Nie zmieniaj ani nie usuwaj jego wierszy.

## Odczyt

Po zakonczeniu doby i ostatnich zapisach wykonaj SELECT w SQL Editor projektu.
Przed koncem okna to raport czesciowy. Godzina oznacza poczatek zapytania w Polsce.
Jeden wiersz na instancje i godzine przechowuje ostatnie sumy narastajace, nie kolejne przyrosty.

```sql
with samples as (
  select split_part(s.id, ':', 4) as godzina,
         split_part(m.key, '/', 1) as widok, split_part(m.key, '/', 2) as operacja,
         (m.value->>'responses')::bigint as n, (m.value->>'known')::bigint as k,
         (m.value->>'bodyBytes')::bigint as b, (m.value->>'unknown')::bigint as u,
         (m.value->>'decoded')::bigint as d, (m.value->>'decodedBytes')::bigint as z
  from public.material_planning_state s cross join lateral jsonb_each(s.state) m
  where s.id like 'diag:egress:20261201:%' and s.updated_by = 'diag-egress'
)
select case when grouping(godzina)=0 then 'godzina' when grouping(widok)=0
            then case when grouping(operacja)=0 then 'widok/operacja' else 'widok' end
            when grouping(operacja)=0 then 'operacja' else 'DOBA' end as przekroj,
       godzina, widok, operacja, sum(n) as odpowiedzi, sum(k) as o_znanym_rozmiarze,
       sum(b) as znane_bajty, round(sum(b)/1000000, 3) as znane_mb,
       sum(u) as bez_rozmiaru_sieciowego, sum(d) as z_nich_tylko_po_rozpakowaniu,
       sum(z) as bajty_tylko_po_rozpakowaniu
from samples
group by grouping sets ((), (godzina), (operacja), (widok), (widok, operacja))
having count(*) > 0
order by grouping(godzina)+grouping(widok)+grouping(operacja) desc,
         przekroj, godzina, sum(b) desc;
```

Czytaj DOBA tylko raz. Godziny, widoki i operacje to rozne podzialy tej samej sumy;
nie dodawaj ich do siebie. Nie dodawaj bajtow po rozpakowaniu do znanych sieciowych.
Szukaj osobno: kartoteki, rejestr-kartotek, podpowiedzi (wyniki), zrodlo-podpowiedzi
(pelne zrodlo wyszukiwania) oraz widoki przygotowania produkcji. Przy braku kontekstu
ekranu operacja nadal jest policzona; widok pozostaje wspolny lub nieustalony.

Brak wiersza nie dowodzi zerowego ruchu. Sprawdz wdrozenie Production, ostrzezenia
EGRESS_DIAGNOSTIC_INCOMPLETE i godziny aktywnosci w logach Data API. W jednej grupie
odpowiedzi = znane + bez rozmiaru. Ten pomiar nie dolicza protokolu, innych klientow,
Studio ani wlasnych zapisow diagnostycznych. W razie roznicy z Usage nie przypisuj jej
proporcjonalnie modulom. Porownuj ten sam projekt, czas i jednostki; wykres dzienny UTC
nie jest ta sama doba co Europe/Warsaw. Znane MB powyzej to 1 000 000 bajtow.
