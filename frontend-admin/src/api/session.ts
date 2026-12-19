// Chỉ tồn tại trong tab này. Không dùng định danh tài khoản hoặc token làm khóa.
let generation = 0;
let controller = new AbortController();

export function sessionSignal(): AbortSignal {
  return controller.signal;
}

export function nextSession(): number {
  const previous = controller;
  controller = new AbortController();
  previous.abort();
  return ++generation;
}
