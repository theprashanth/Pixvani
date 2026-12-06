import m001 from './001_initial.sql?raw'
import m002 from './002_discovery.sql?raw'
import m003 from './003_duplicates.sql?raw'
import m004 from './004_faces.sql?raw'
import m005 from './005_moments.sql?raw'
import m006 from './006_quality.sql?raw'
import m007 from './007_eye_resolution.sql?raw'
import m008 from './008_references.sql?raw'
import m009 from './009_selection.sql?raw'
import m010 from './010_favourites.sql?raw'
import m011 from './011_exports.sql?raw'
import m012 from './012_export_metadata.sql?raw'
import m013 from './013_person_covers.sql?raw'
import m014 from './014_marks.sql?raw'
import m015 from './015_camera_clocks.sql?raw'
import m016 from './016_restore_confirmed_keeps.sql?raw'
import m017 from './017_suggestions.sql?raw'
import m018 from './018_person_recognition.sql?raw'
import m019 from './019_faces_cluster_index.sql?raw'

export interface Migration { version: number; name: string; sql: string }

/** Ordered, append-only list. Never edit a shipped migration; add a new one. */
export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'initial', sql: m001 },
  { version: 2, name: 'discovery', sql: m002 },
  { version: 3, name: 'duplicates', sql: m003 },
  { version: 4, name: 'faces', sql: m004 },
  { version: 5, name: 'moments', sql: m005 },
  { version: 6, name: 'quality', sql: m006 },
  { version: 7, name: 'eye_resolution', sql: m007 },
  { version: 8, name: 'references', sql: m008 },
  { version: 9, name: 'selection', sql: m009 },
  { version: 10, name: 'favourites', sql: m010 },
  { version: 11, name: 'exports', sql: m011 },
  { version: 12, name: 'export_metadata', sql: m012 },
  { version: 13, name: 'person_covers', sql: m013 },
  { version: 14, name: 'marks', sql: m014 },
  { version: 15, name: 'camera_clocks', sql: m015 },
  { version: 16, name: 'restore_confirmed_keeps', sql: m016 },
  { version: 17, name: 'suggestions', sql: m017 },
  { version: 18, name: 'person_recognition', sql: m018 },
  { version: 19, name: 'faces_cluster_index', sql: m019 }
]
