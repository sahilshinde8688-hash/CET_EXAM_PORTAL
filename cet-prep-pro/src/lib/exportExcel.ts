import type { AuthUser } from './api'

export interface ExportStudentOptions {
  batch?: string | number
  classLevel?: string
  status?: string
  filename?: string
}

export async function exportStudentsToExcel(
  students: AuthUser[],
  options: ExportStudentOptions = {}
) {
  const { batch, classLevel, status, filename } = options

  // Filter students based on batch and status if provided
  let filtered = [...students]
  if (status && status !== 'All') {
    filtered = filtered.filter(s => (s.status || 'pending').toLowerCase() === status.toLowerCase())
  }
  if (batch && batch !== 'All') {
    filtered = filtered.filter(s => String(s.batch) === String(batch))
  }
  if (classLevel && classLevel !== 'All') {
    filtered = filtered.filter(s => s.classLevel === classLevel)
  }

  const formatStudentRow = (s: AuthUser) => {
    return {
      'Name of the student': s.name || '',
      'Email ID': s.email || '',
      'Student Unique No.': s.mhcetId || s._id || s.id || 'Pending',
      'Username': s.mhcetId || s.email || '',
      'Batch': s.batch ? `Batch ${s.batch}` : 'N/A',
      'Class': s.classLevel || 'Not set',
      'Branch': s.branch || 'N/A',
      'Phone Number': s.phone || 'N/A',
      'Status': s.status ? (s.status.charAt(0).toUpperCase() + s.status.slice(1)) : 'Pending',
      'Registered Date': s.createdAt ? new Date(s.createdAt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      }) : 'N/A',
    }
  }

  const ExcelJS = await import('exceljs')
  const wb = new ExcelJS.Workbook()

  const colWidths = [
    { wch: 26 }, // Name of the student
    { wch: 28 }, // Email ID
    { wch: 20 }, // Student Unique No.
    { wch: 20 }, // Username
    { wch: 14 }, // Batch
    { wch: 14 }, // Class
    { wch: 16 }, // Branch
    { wch: 16 }, // Phone Number
    { wch: 14 }, // Status
    { wch: 16 }, // Registered Date
  ]

  // If exporting a single specific batch
  if (batch && batch !== 'All') {
    const rows = filtered.map(formatStudentRow)
    const ws = wb.addWorksheet(`Batch ${batch}`)
    const batchRows = rows.length > 0 ? rows : [
      {
        'Name of the student': 'No students found for this batch',
        'Email ID': '',
        'Student Unique No.': '',
        'Username': '',
        'Batch': String(batch),
        'Class': classLevel || '',
        'Branch': '',
        'Phone Number': '',
        'Status': '',
        'Registered Date': '',
      }
    ]
    ws.columns = Object.keys(batchRows[0]).map((key, index) => ({
      key,
      header: key,
      width: colWidths[index]?.wch || 20,
    }))
    batchRows.forEach(row => ws.addRow(row))
  } else {
    // All Batches: master sheet + batch-wise tab sheets
    const masterRows = filtered.map(formatStudentRow)
    const wsMaster = wb.addWorksheet('All Students')
    if (masterRows.length) {
      wsMaster.columns = Object.keys(masterRows[0]).map((key, index) => ({
        key,
        header: key,
        width: colWidths[index]?.wch || 20,
      }))
      masterRows.forEach(row => wsMaster.addRow(row))
    }

    // Find all distinct batches present
    const batches = Array.from(new Set(students.map(s => s.batch).filter(Boolean))).sort()
    batches.forEach(b => {
      const batchStudents = filtered.filter(s => s.batch === b)
      if (batchStudents.length > 0) {
        const batchRows = batchStudents.map(formatStudentRow)
        const wsBatch = wb.addWorksheet(`Batch ${b}`)
        wsBatch.columns = Object.keys(batchRows[0]).map((key, index) => ({
          key,
          header: key,
          width: colWidths[index]?.wch || 20,
        }))
        batchRows.forEach(row => wsBatch.addRow(row))
      }
    })
  }

  const dateStr = new Date().toISOString().slice(0, 10)
  const defaultFilename = batch && batch !== 'All'
    ? `Students_Batch_${batch}_${dateStr}.xlsx`
    : `Students_Batchwise_${dateStr}.xlsx`

  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename || defaultFilename
  anchor.click()
  URL.revokeObjectURL(url)
}
