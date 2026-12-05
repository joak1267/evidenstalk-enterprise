# eVidensTalk Enterprise

Aplicación de escritorio orientada a la **preservación, indexación y análisis forense de conversaciones de WhatsApp**, combinando almacenamiento local de alto rendimiento (`SQLite FTS5`), sincronización/licenciamiento en la nube (`Supabase`) y transcripción de audio **100% local con IA** (`@xenova/transformers`).

🔗 **Demo Web / Landing:** [evidenstalk.vercel.app](https://evidenstalk.vercel.app/)

---

## Arquitectura y Stack

* **Frontend:** React 19, Vite, `react-virtuoso` (renderizado virtualizado para historiales extensos)
* **Desktop Runtime:** Electron (`electron-builder`) + proceso principal con IPC seguro
* **Base de Datos Híbrida:**
  * **Local:** `better-sqlite3` con índice de búsqueda de texto completo (**FTS5**)
  * **Nube:** `Supabase` (autenticación y sincronización)
* **Audio e IA Local:** `@xenova/transformers`, `fluent-ffmpeg`, `ffmpeg-static`, `wavefile`
* **Seguridad / Licenciamiento:** `bcryptjs`, `node-machine-id`

---

## Funcionalidades Principales

* **Importación e indexación rápida:** procesa exportaciones de chats y construye una base SQLite local con búsqueda instantánea full-text (FTS5).
* **Transcripción offline de notas de voz:** convierte audios a formato compatible y ejecuta inferencia local sin enviar evidencia sensible a servidores externos.
* **Rendimiento en grandes volúmenes:** listas virtualizadas para navegar miles de mensajes sin degradación de memoria.
* **Empaquetado multiplataforma:** build optimizado para distribución de escritorio con Electron.

---

## Instalación y Uso Local

### 1. Clonar e instalar dependencias
```bash
git clone https://github.com/joak1267/evidenstalk-enterprise.git
cd evidenstalk-enterprise
npm install
```

### 2. Configurar variables de entorno
Copiá el archivo de ejemplo y completá tus credenciales de Supabase:
```bash
cp .env.example .env
```

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
```

### 3. Ejecutar en desarrollo
```bash
# Levanta Vite + Electron en paralelo
npm run dev
```

### 4. Compilar para producción
```bash
# Build web
npm run build

# Empaquetar instalador de escritorio (Electron)
npm run dist
```

---

## Estructura del Proyecto

```text
evidenstalk-enterprise/
├── electron/        # Proceso principal de Electron, IPC y lógica SQLite
├── src/             # Interfaz React 19, componentes y cliente Supabase
├── public/          # Recursos estáticos
├── .env.example     # Plantilla de variables de entorno
└── vite.config.js   # Configuración de build con Vite
```

---

## Autor

**Joaquín Gil Apesteguia** · [GitHub](https://github.com/joak1267) · [Portafolio](https://portafolio-joa-tech.vercel.app/)
