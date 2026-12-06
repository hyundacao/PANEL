# Pomiar PostgREST: poniedzialek 7 grudnia 2026

Okno w produkcji: 07.12 00:00 do 08.12 01:00 (Warszawa, koniec wylaczny). Godziny 0..23 to lokalny poniedzialek, a 1..24 to poniedzialek UTC dla porownania z dziennym Egress. Rano 06:00..08:00 to koszyki 06 i 07. Przed koncem dnia raport jest czesciowy. Wdrozyc przed poczatkiem; po wdrozeniu otworzyc lub odswiezyc aplikacje przed praca, nie w trakcie edycji. Nie ma migracji ani powtorek wpisow spisu.

## Odczyt tylko do wgladu

W osobnym, tymczasowym zapytaniu SQL Editor (Database), nie w pliku migracji 14, uruchom jeden SELECT. Nie skanuje logow. Czyta wylacznie godzinowe sumy tego pomiaru.

```sql
with samples as (
  select split_part(s.id, ':', 4) as godzina,
         split_part(m.key, '/', 1) as widok, split_part(m.key, '/', 2) as operacja,
         split_part(m.key, '/', 3) as czynnosc, split_part(m.key, '/', 4) as etap,
         (m.value->>'responses')::bigint as n, (m.value->>'known')::bigint as k,
         (m.value->>'bodyBytes')::bigint as b, (m.value->>'unknown')::bigint as u,
         (m.value->>'decodedBytes')::bigint as z
  from public.material_planning_state s cross join lateral jsonb_each(s.state) m
  where s.id like 'diag:egress:20261207:%' and s.updated_by = 'diag-egress'
), totals as (
  select case when grouping(godzina)=0 then 'godzina'
              when grouping(widok)=0 and grouping(operacja)=0 then 'widok/operacja'
              when grouping(widok)=0 then 'widok'
              when grouping(czynnosc)=0 and grouping(operacja)=0 then 'przyczyna/etap/operacja'
              when grouping(czynnosc)=0 then 'przyczyna'
              when grouping(etap)=0 then 'etap'
              when grouping(operacja)=0 then 'operacja' else 'DOBA' end as przekroj,
         godzina, widok, operacja, czynnosc, etap,
         sum(n) as n, sum(k) as k, sum(b) as b, sum(u) as u, sum(z) as z
  from samples where godzina between '00' and '23'
  group by grouping sets ((), (godzina), (widok), (operacja), (widok,operacja),
                          (czynnosc), (etap), (czynnosc,etap,operacja))
  having count(*) > 0
  union all
  select 'DOBA-UTC', null, null, null, null, null, sum(n), sum(k), sum(b), sum(u), sum(z)
  from samples where godzina between '01' and '24' having count(*) > 0
)
select przekroj, godzina, widok, operacja, czynnosc, etap, n as odpowiedzi,
       k as o_znanym_rozmiarze, b as znane_bajty, round(b/1000000,3) as znane_mb,
       round(100*b/nullif(sum(b) over(partition by przekroj),0),2) as procent_znanych_bajtow,
       u as bez_rozmiaru_sieciowego, z as bajty_tylko_po_rozpakowaniu
from totals
order by case przekroj when 'DOBA' then 0 when 'DOBA-UTC' then 1 when 'przyczyna' then 2
         when 'etap' then 3 when 'operacja' then 4 when 'przyczyna/etap/operacja' then 5 else 6 end,
         przekroj, znane_bajty desc, godzina;
```

- Zacznij od **przyczyna** (ranking MB): szukanie, wybor materialu, zapis pozycji/zestawu, odswiezenie po zapisie, pozostale odczyty dnia i inne akcje. **przyczyna/etap/operacja** pokazuje, jakie dokladnie odpowiedzi odpowiadaja za koszt danej czynnosci. Kazdy przekroj jest osobnym podzialem tej samej sumy.
- **etap = sesja** liczy odpowiedzi na rzeczywiste sprawdzenie konta i grup dostepu, rowniez w innych modulach. **lista-autorow-wpisow** to inny odczyt: slownik kont do decyzji o edycji starych wpisow; nie jest ponownym logowaniem. **operacja = kartoteki** to surowa tabela, **kartoteki-dopasowane** to lookup, a **podpowiedzi** to RPC szukania.
- Znacznik przyczyny przychodzi przed kontrola sesji. Stare karty bez naglowka: operacje po autoryzacji sa oznaczane na podstawie akcji serwera, lecz odswiezenie z takiej karty jest zwyklym odczytem dnia, a kontrola sesji przed odczytaniem akcji moze miec przyczyne "pozostale". Rowniez wznowienie opoznionego, offline odczytu nie jest przypisywane po samym czasie zdarzenia.
- Licznik nie pobiera ponownie zadnych danych do pomiaru. Przechowuje sumy wedlug stalych etykiet, bez fraz, nazw materialow, kont, tokenow czy identyfikatorow zlecen. Brak naglowka rozmiaru: mierzy odebrane fragmenty transportu, gdy dostepne; rozmiaru rozpakowanego JSON nigdy nie dodaje do bajtow sieciowych.
- Raport ok. 17:00 obejmie poranek, ale nie jest zamknieciem doby. Porownaj **DOBA-UTC** (po ostatnich zapisach i odswiezeniu panelu) z PostgREST Egress tego samego projektu i dnia. Podaj znane MB, liczbe odpowiedzi bez rozmiaru i roznice do Usage osobno. Bez wierszy nie oznacza zera. Kontroluj status wdrozenia i ostrzezenia EGRESS_DIAGNOSTIC_INCOMPLETE. Licznik nie obejmuje danych innych klientow PostgREST, Studio, narzutu protokolu ani odpowiedzi na zapis samej diagnostyki.
