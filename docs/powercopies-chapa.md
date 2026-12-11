# PowerCopies de chapa para CIMA (Aerospace Sheet Metal, CATIA V5)

Guía para crear en el equipo con CATIA las plantillas que CIMA instancia para construir piezas de chapa nativas.
CIMA prepara las entradas (planos, líneas, puntos) y rellena los parámetros; la PowerCopy crea la operación ASD.

## 1. Reglas comunes (todas las PowerCopies)

1. **Pieza de partida**: créalas en una pieza nueva hecha **desde vuestro modelo de inicio ASD** (con Sheet Metal
   Parameter y su tabla de espesores). Todas en **un único CATPart** (ej. `CIMA_CHAPA.CATPart`), una PowerCopy por
   operación, y después regístralas en el catálogo (`POWERCOPYCIMA.catalog`).
2. **Entradas geométricas** en el set `Imported_Elements` (planos, líneas, puntos, curvas); nada de aristas o caras
   de la propia chapa como entrada salvo donde se indica (elemento base).
3. **Componentes**: las operaciones ASD **siguen dentro del PartBody** (CATIA lo exige). Lo que cambia es qué
   eliges al definir la PowerCopy: si CATIA te deja, marca en el árbol **solo las operaciones** (Web.1,
   Surfacic Flange.1…) en vez del nodo PartBody; así, al instanciar, se añaden al cuerpo activo de la pieza destino.
   Si no te deja o el resultado no es válido, deja el PartBody como componente y anota en la prueba dónde cae.
4. **Nombres de entradas** (pestaña *Inputs*): renómbralas con los nombres de esta guía, en mayúsculas, sin acentos
   ni espacios. CIMA las busca por nombre.
5. **Parámetros** (pestaña *Parameters*): publica los que indica cada caso y renómbralos igual que aquí.
6. **Espesor y radio de doblado**: **no** los publiques; salen del Sheet Metal Parameter de la pieza (CIMA elige la
   fila de la tabla).
7. **Prueba cada PowerCopy** en otra pieza nueva del modelo de inicio ASD: *Insertar › Instanciar desde documento*,
   con entradas distintas a las originales. Anota si sale bien, dónde cae (PartBody u otro cuerpo) y hacia qué lado
   va el material.

## 2. PowerCopies a crear (por prioridad)

| Nº | Nombre de la PowerCopy | Qué crea | Prioridad |
|---|---|---|---|
| P1 | `CIMA_WEB_FLANGE` | Web + 1 flange (la que ya tienes) | Hecha: ajustar |
| P1b | `CIMA_WEB` | Solo el web | Alta |
| P2 | `CIMA_FLANGE` | Flange sobre un web o flange existente | **Muy alta** |
| P3 | `CIMA_JOGGLE` | Joggle en un flange | Alta |
| P4 | `CIMA_ALIGERAMIENTO` | Aligeramiento con pestaña (Flanged Cutout) | Alta |
| P5 | `CIMA_BEAD` | Nervio de rigidez (Bead) | Media |
| P6 | `CIMA_TALADRO` | Taladro / recorte (piloto, utillaje, paso) | Media |

### P1 · `CIMA_WEB_FLANGE` (la actual: solo ajustes)
- Componentes: Web.1 + Surfacic Flange.1 (siguen en el PartBody; ver regla 3).
- Entradas: `PLANO_WEB` (Plane.1), `BORDE_FLANGE` (Line.2), `BORDE_OPUESTO` (Line.3), `LATERAL_1` (Line.1),
  `LATERAL_2` (Line.4), `PLANO_FLANGE` (Plane.2).
- Publicar: `ALTURA_FLANGE` (longitud EOP del flange), `ANGULO_FLANGE` (si el flange lo admite).

### P1b · `CIMA_WEB`
- Construcción: Web limitado por 4 líneas en su plano (como el de P1, sin flange).
- Entradas: `PLANO_WEB`, `BORDE_1`, `BORDE_2`, `BORDE_3`, `BORDE_4` (en orden alrededor del contorno).
- Publicar: nada.

### P2 · `CIMA_FLANGE` (la más importante)
- Construcción: Surfacic Flange cuya **base** es un web existente (y prueba también sobre un flange existente:
  así salen U, Z, omega y costillas).
- Entradas: `BASE` (el web o flange existente), `PLANO_FLANGE` (plano de apoyo del flange), y si el flange lo pide,
  `LIMITE_1` y `LIMITE_2` (planos que cortan los extremos del flange).
- Publicar: `ALTURA_FLANGE`, `ANGULO_FLANGE`.
- Prueba extra: instanciarla 2 veces sobre el mismo web en bordes opuestos (perfil en U).

### P3 · `CIMA_JOGGLE`
- Construcción: Joggle sobre un flange.
- Entradas: `FLANGE` (flange existente), `PLANO_JOGGLE` (plano donde empieza el joggle).
- Publicar: `PROFUNDIDAD_JOGGLE`, `LONGITUD_JOGGLE` (transición / runout) y el lado si es parámetro.

### P4 · `CIMA_ALIGERAMIENTO`
- Construcción: Flanged Cutout circular en el web (agujero de aligeramiento con pestaña).
- Entradas: `WEB` (web existente), `CENTRO` (punto en el plano del web; en el set `Lightening_Holes`).
- Publicar: `DIAMETRO`, `ALTURA_PESTANA` (y radio de la pestaña si es parámetro).
- Si usáis aligeramientos no circulares, haz una segunda con un boceto de perfil como entrada (`PERFIL`).

### P5 · `CIMA_BEAD`
- Construcción: Bead (nervio) sobre el web siguiendo una curva.
- Entradas: `WEB`, `GUIA` (línea o curva en el plano del web; en el set `Beads`).
- Publicar: `LONGITUD` si no la da la guía; el estándar (BeadStd) sale de la tabla.

### P6 · `CIMA_TALADRO`
- Construcción: el taladro/recorte que uséis en ASD (Cut Out circular o taladro estándar).
- Entradas: `SOPORTE` (web o flange), `CENTRO` (punto; en `Holes`, `Pilot_Holes` o `Tooling_Holes`).
- Publicar: `DIAMETRO`.

## 3. Qué me tienes que pasar

1. El CATPart con todas las PowerCopies y el `.catalog`.
2. Por cada PowerCopy, una captura de las pestañas **Inputs** y **Parameters** de *Powercopy Definition*.
3. El resultado de la prueba de instanciación de cada una:
   - ¿sale bien? (si no, el mensaje de CATIA);
   - ¿cae en el PartBody o crea otro cuerpo?;
   - ¿hacia qué lado va el material respecto a `PLANO_WEB` / `PLANO_FLANGE`?
4. Si alguna operación no se deja meter en una PowerCopy, dime cuál y qué mensaje da.

Con P1, P2 y P4 ya se pueden hacer angulares, perfiles en U, Z y omega, y costillas con aligeramientos.
