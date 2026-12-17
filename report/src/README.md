# Магістерська робота

Тема: «Вебзастосунок для автоматизованого розрахунку та моделювання внутрішньобудинкової електромережі».
Описує застосунок «Кімната 3D» (клієнт у `code/`, сервер у `server/`).

## Збірка

Компілятор **XeLaTeX** (шрифти лежать у `fonts/`). Команди виконуються з каталогу `report/src`:

```bash
xelatex main.tex
xelatex main.tex
xelatex main.tex
```

Кілька прогонів потрібні для змісту, номерів джерел і лічильників у рефераті
(сторінки, рисунки, таблиці, джерела, додатки підставляються автоматично).
Замість трьох команд можна використати `latexmk -xelatex main.tex` (потрібен Perl)
або завантажити каталог `src` в Overleaf і вибрати компілятор XeLaTeX.

## Структура

| Файл | Вміст |
| --- | --- |
| `main.tex` | Порядок підключення частин роботи |
| `preamble/titlepage.tex` | Макроси титулки, рецензії та завдання (шаблон кафедри nuwm-lab/latex-template, гілка `example/qualification-work`) |
| `preamble/thesis.tex` | Лічильники реферату, посилання на джерела, додатки |
| `preamble/` (решта) | Пакети, сторінка, заголовки, рисунки, зміст |
| `sections/00_title.tex`, `00_review.tex`, `00_task.tex` | Дані титульної сторінки, бланк рецензії, завдання на роботу |
| `sections/00_abstract.tex`, `00_abstract_en.tex` | Реферат та Abstract (анотації українською й англійською) |
| `sections/00_abbreviations.tex` | Перелік умовних позначень |
| `sections/01_intro.tex` | Вступ |
| `sections/02_analysis.tex` | Розділ I: актуальність, норми, аналоги, вимоги |
| `sections/03_design.tex` | Розділ II: технології, прецеденти, архітектура, БД, алгоритми |
| `sections/04_implementation.tex` | Розділ III: реалізація, інтерфейс, приклади |
| `sections/04b_testing.tex` | Розділ IV: тестування, незалежний перерахунок, продуктивність, розгортання |
| `sections/05_conclusions.tex` | Висновки |
| `sections/06_references.tex` | Список використаних джерел |
| `sections/07_appendices.tex` | Додатки А–Г: фрагменти коду |
| `assets/*.tex` | Діаграми TikZ (вбудовуються командою `\settikz`, окремо не компілюються) |
| `assets/screens/` | Знімки інтерфейсу |

## Що заповнити перед захистом

- Завдання: номер і дата наказу, строк подання (`sections/00_task.tex`); рецензент і дата (`00_title.tex`, `00_review.tex`).
- Титульна сторінка: підписи та дата допуску; науковий консультант і в. о. завідувача (`sections/00_title.tex`).

## Як додавати вміст

- Рисунок: `\setscreenshot[fig:мітка]{0.8\textwidth}{assets/screens/файл.png}{Підпис}`.
- Таблиця: обрамити `\tablestart ... \tableend` (інакше вона не врахується в рефераті).
- Джерело: додати в `06_references.tex` з `\bibkey{ключ}` і посилатися `\ct{ключ}`.

## Відтворення даних із розділів III і IV

Команди виконуються з каталогу `report/src/assets`. Потрібні залежності сервера
(`npm install` у `server/`).

| Команда | Що перевіряє |
| --- | --- |
| `python verify_calc.py` | незалежний перерахунок показників контрольної сцени |
| `python verify_lines.py` | незалежний перерахунок ліній (потрібен `example-metrics.json` із `make_screenshots.mjs`) |
| `node measure_drywall.mjs` | режими розкрою та час розрахунку |
| `node measure_api.mjs` | час відповіді сервера |
| `node make_screenshots.mjs` | знімки інтерфейсу та показники прикладів |
| `node tests/start-page.mjs` (а також `editor`, `wall-plan`, `wiring`, `calculations`, `templates`, `lines`, `examples`) | сценарні тести інтерфейсу |
| `node make_appendices.mjs` | перегенерація `sections/07_appendices.tex` із поточного коду |

Знімки та сценарні тести потребують Windows із Microsoft Edge та інтернету.
Тести сервера: `npm test` у каталозі `server/`.

Додатки містять копії фрагментів коду; після змін у коді їх оновлює `node make_appendices.mjs`.
