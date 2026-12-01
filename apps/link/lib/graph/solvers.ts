export const VARIABLE_SOLVERS = [
  ['auto', 'auto (Automatic)'],
  ['ode45', 'ode45 (Dormand-Prince)'],
  ['ode23', 'ode23 (Bogacki-Shampine)'],
  ['ode113', 'ode113 (Adams-Bashforth-Moulton)'],
  ['ode15s', 'ode15s (Stiff/NDF)'],
  ['ode23s', 'ode23s (Rosenbrock)'],
  ['ode23t', 'ode23t (Trapezoidal)'],
  ['ode23tb', 'ode23tb (TR-BDF2)'],
] as const

export const FIXED_SOLVERS = [
  ['auto', 'auto (Automatic)'],
  ['ode8', 'ode8 (Dormand-Prince RK8(7))'],
  ['ode5', 'ode5 (Dormand-Prince)'],
  ['ode4', 'ode4 (4th-order Runge-Kutta)'],
  ['ode3', 'ode3 (Bogacki-Shampine)'],
  ['ode2', 'ode2 (Heun)'],
  ['ode1', 'ode1 (Euler)'],
  ['ode14x', 'ode14x (Extrapolation)'],
] as const
