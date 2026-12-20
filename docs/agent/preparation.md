# Przygotowanie Produkcji

## Punkty Wejscia

| Temat | Plik | Kotwice |
| --- | --- | --- |
| Glowny ekran i import | [page](<../../src/app/(main)/przygotowanie-produkcji/page.tsx>) / [API](<../../src/app/api/przygotowanie-produkcji/route.ts>) | |
| Dzien produkcyjny / arkusz planu | [productionPlanDate](<../../src/lib/utils/productionPlanDate.ts>) / [productionPlanWorkbook](<../../src/lib/utils/productionPlanWorkbook.ts>) | |
| Cykl zycia, kolejny dzien, ponowne zadanie | [productionTaskLifecycle](<../../src/lib/utils/productionTaskLifecycle.ts>) | `resetProductionTaskForNewDay`, `shouldCarryProductionTask`, `appendProductionWorkEvent` |
| Cykliczne | [productionRecurringTasks](<../../src/lib/utils/productionRecurringTasks.ts>) / [RecurringTasksSettings](<../../src/components/production-preparation/RecurringTasksSettings.tsx>) | |
| Osobiste zadania | [API](<../../src/app/api/przygotowanie-produkcji/personal-tasks/route.ts>) / [helper](<../../src/lib/utils/productionPersonalTasks.ts>) / [panel](<../../src/components/production-preparation/PersonalTasksPanel.tsx>) | |
| Narzedziownia / powrot formy | [productionToolroomTasks](<../../src/lib/utils/productionToolroomTasks.ts>) | |
| Historia, postep i przywracanie | [productionWorkPlan](<../../src/lib/utils/productionWorkPlan.ts>) / [productionWorkProgress](<../../src/lib/utils/productionWorkProgress.ts>) / [productionWorkRestore](<../../src/lib/utils/productionWorkRestore.ts>) | |
| Komentarze zespolu / rozliczajacego | [productionTeamComments](<../../src/lib/utils/productionTeamComments.ts>) / [productionWorkComments](<../../src/lib/utils/productionWorkComments.ts>) / [ustawienia](<../../src/components/production-preparation/TeamCommentsSettings.tsx>) | |
| Technologia zadania: API i projekcja | [reference API](<../../src/app/api/przygotowanie-produkcji/reference/route.ts>) / [productionTaskReference](<../../src/lib/utils/productionTaskReference.ts>) / [TaskTechnologyPreview](<../../src/components/production-preparation/TaskTechnologyPreview.tsx>) | |
| Hala i wykresy | [TaskHallSelect](<../../src/components/production-preparation/TaskHallSelect.tsx>) / [ProductionReportCharts](<../../src/components/production-preparation/ProductionReportCharts.tsx>) | |

## Dane I Zaleznosci

- Sam komentarz: `commentNeedsToolroomSync` sprawdza powiazania po kluczu i starych notatkach. Pelny odczyt po zapisie nadal sluzy do synchronizacji i historii; przy powiazanych zadaniach pozostaje tez odczyt przed zapisem.

- Glowny endpoint GET/POST obsluguje sesje i akcje zadan; osobiste zadania i podglad maja osobne endpointy. Nie przenos ich do `api/app` bez potrzeby.
- Plan pracy: "Do zrobienia" uzywa sesji wybranej daty; "Wykonane" filtruje po warszawskiej dacie completedAt. recentCompleted z byCompletionDay uwzglednia wykonania z innego planu; planDate nadal wskazuje zrodlo, nie dzien wykonania. Retencja i przywracanie bez zmian.
- Dzien roboczy jest wspolny dla importu, przypisan i zadan dodatkowych. `ProductionDay` ma klucz daty: zmiana dnia odcina poprzednia liste, wybor arkusza i spoznione odpowiedzi; zakladka Do zrobienia/Wykonane pozostaje wybrana.
- Plan zmian: `parseTasks` pomija ukryte wiersze zlecen i naglowki tabeli, zachowuje numery wierszy. Narzedziownia i lakiernia sa biezace; "Planowane zmiany zlecen" (dawniej "form") to `planned` poza rozpiska materialowa, z terminem z A w polu `material`. `mergeImportedTasks` zachowuje przypisania przy ponownym imporcie.
- Zadania osobiste: [polling](<../../src/components/production-preparation/personalTasksPolling.ts>) co 30 s tylko na widocznej karcie; po powrocie odczyt bez nakladania zapytan.
- Tabele: `przygotowanie_produkcji_sessions`, `przygotowanie_produkcji_tasks`, `przygotowanie_produkcji_history`. [SQL 06](<../../supabase/06_przygotowanie_produkcji.sql>).
- `ensureRecurringTaskInstances`: otwarcie sprawdza samo `task_key`; pelny rekord tylko do synchronizacji zmienionej definicji. Reset dnia nie usuwa historii ani cyklicznych.
- Kolejki: `productionWorkQueueForTeam` daje pierwszenstwo otwartym zadaniom dodatkowym; wykonane zostaja na koncu. `processTasksByEngineer` korzysta z tej samej kolejnosci. To uklad widoku, nie zmiana dat, uprawnien ani zapisu zadan.
- Na dole kolumny `visibleQueue` pokazuje niewykonane anulowane prace danego dzialu poza licznikiem i kopia kolumny. Administrator edytuje i przywraca przez `toggleKind`. `mergeImportedTasks` anuluje przy wypadnieciu z planu, nie ponawia anulowania pracy przywroconej poza planem; `ensureUniqueTaskIds` zachowuje klucze istniejacych prac i powrotow.
- Podglad -> `productionTaskReference` -> `material_planning_state`: wspolna biblioteka i opublikowane projekcje planow uzytkownikow. To rzeczywista zaleznosc od [planowania](<planning.md>), nie niezalezna kopia technologii.
- Zmiany przypisan technologii/haly w planowaniu sprawdz takze w `reference API`; zmiany komentarzy sprawdz w [uprawnieniach](<security-data.md>).

## Testy

- Dzien/import: [productionPlanWorkbook](<../../src/lib/utils/productionPlanWorkbook.test.mjs>), [productionPlanView](<../../src/lib/utils/productionPlanView.test.mjs>).
- Zadania: [productionTaskLifecycle](<../../src/lib/utils/productionTaskLifecycle.test.mjs>), [productionTaskPreparation](<../../src/lib/utils/productionTaskPreparation.test.mjs>), [productionPersonalTasks](<../../src/lib/utils/productionPersonalTasks.test.mjs>), [productionToolroomTasks](<../../src/lib/utils/productionToolroomTasks.test.mjs>).
- Kolejnosc zadan: [productionWorkQueue](<../../src/lib/utils/productionWorkQueue.test.mjs>) oraz `productionPlanView` dla kolumn inzynierow.
- Podglad: [productionTaskReference](<../../src/lib/utils/productionTaskReference.test.mjs>), [productionTechnologyPreview](<../../src/lib/utils/productionTechnologyPreview.test.mjs>).
- Historia/komentarze: [productionWorkHistoryList](<../../src/lib/utils/productionWorkHistoryList.test.mjs>), [productionWorkComments](<../../src/lib/utils/productionWorkComments.test.mjs>), [productionTeamComments](<../../src/lib/utils/productionTeamComments.test.mjs>).
