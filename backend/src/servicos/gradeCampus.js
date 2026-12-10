// Configuração de horários do campus: dias letivos e tempos de cada turno.
// Usada no período importado do Batcaverna; o gestor ajusta depois em Grade horária.
// O frontend tem a mesma sugestão em GradeHorariaView.vue.
export const DIAS_CAMPUS = [1, 2, 3, 4, 5]

export const TURNOS_CAMPUS = [
  {
    nome: 'Matutino',
    tempos: [
      ['07:00', '07:50'],
      ['07:50', '08:40'],
      ['08:40', '09:30'],
      ['09:50', '10:40'],
      ['10:40', '11:30'],
      ['11:30', '12:20'],
    ],
  },
  {
    nome: 'Vespertino',
    tempos: [
      ['13:00', '13:50'],
      ['13:50', '14:40'],
      ['14:40', '15:30'],
      ['15:50', '16:40'],
      ['16:40', '17:30'],
      ['17:30', '18:20'],
    ],
  },
  {
    nome: 'Noturno',
    tempos: [
      ['18:30', '19:15'],
      ['19:15', '20:00'],
      ['20:00', '20:45'],
      ['21:00', '21:45'],
      ['21:45', '22:30'],
    ],
  },
]
