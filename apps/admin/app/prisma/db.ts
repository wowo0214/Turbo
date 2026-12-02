import { createDatabase } from './client'
import 'dotenv/config'

export const db = createDatabase(process.env['DATABASE_URL']!)
