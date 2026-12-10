/**
 * Steps of Ajustín's tour. Targets are `data-tour` attributes of the interface; a step whose target is not
 * on screen is shown centred, without spotlight.
 */
import type { TourStep } from './tour'

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'welcome',
    title: '¡Hola! Soy Ajustín',
    text: 'La llave inglesa de CIMA. En unos 2 minutos te enseño lo esencial. Puedes salir cuando quieras con la X o con Esc.',
  },
  {
    id: 'composer',
    title: 'Cuéntame qué pieza necesitas',
    text: 'Descríbela con tus palabras y tus medidas: cuanto más concreta, mejor. Con el clip adjuntas documentos de requisitos, imágenes o bocetos, o arrástralos sobre la caja.',
    target: ['composer'],
    sides: ['right', 'top'],
  },
  {
    id: 'model-picker',
    title: 'Elige el motor de IA',
    text: 'Aquí escoges el modelo que genera tus piezas; sus iconos indican si acepta texto, imágenes y vídeo. Los modelos y las claves se configuran en Ajustes › Modelos de IA.',
    target: ['model-picker'],
    sides: ['right', 'bottom', 'top'],
  },
  {
    id: 'viewer',
    title: 'Tu pieza, en 3D',
    text: 'El modelo aparece aquí. Arrastra para orbitar, usa la rueda para acercarte y las vistas estándar para encuadrar.',
    target: ['viewer'],
    sides: ['left', 'right'],
  },
  {
    id: 'viewer-tools',
    title: 'Cotas 3D y vista en corte',
    text: 'Muestra las cotas y los taladros sobre el modelo, o córtalo para ver su interior.',
    target: ['annotations-toggle', 'clip-toggle'],
    fallback: ['viewer-toolbar'],
    sides: ['bottom', 'left'],
  },
  {
    id: 'params',
    title: 'Parámetros vivos',
    text: 'Mueve los deslizadores para cambiar las medidas: el modelo se reconstruye al instante.',
    target: ['tab-params'],
    spot: 'panel',
    tab: 'params',
    sides: ['left'],
  },
  {
    id: 'tree',
    title: 'Árbol de operaciones',
    text: 'Cada operación de la pieza, en orden. Cambia colores o suprime una operación para ver cómo queda sin ella.',
    target: ['tab-tree'],
    spot: 'panel',
    tab: 'tree',
    sides: ['left'],
  },
  {
    id: 'catia',
    title: 'Directo a CATIA',
    text: 'Conecta con CATIA V5 o 3DEXPERIENCE y envía el modelo como pieza nativa, con parámetros y fórmulas. También puedes traer una pieza de CATIA para modificarla o diseñar a su alrededor.',
    target: ['tab-catia'],
    spot: 'panel',
    tab: 'catia',
    sides: ['left'],
  },
  {
    id: 'drawing',
    title: 'Plano 2D automático',
    text: 'Vistas, cotas y secciones al momento. Descárgalo en PDF o SVG, o créalo como CATDrawing nativo en CATIA.',
    target: ['tab-drawing'],
    spot: 'panel',
    tab: 'drawing',
    sides: ['left'],
  },
  {
    id: 'templates-export',
    title: 'Plantillas y exportación',
    text: 'Empieza desde una plantilla paramétrica o exporta el modelo a STEP y STL.',
    target: ['templates', 'export'],
    sides: ['bottom'],
  },
  {
    id: 'help',
    title: '¡Listo para diseñar!',
    text: 'Si te surge una duda, la Ayuda (F1) lo explica todo. Y si quieres repasar, pulsa mi botón. ¡Manos a la obra!',
    target: ['help', 'ajustin'],
    sides: ['bottom', 'left'],
  },
]
