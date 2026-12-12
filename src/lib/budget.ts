/**
 * Workers 무료 플랜은 실행 1회당 하위 요청(외부 fetch, D1 쿼리 등)이 50개로 제한된다.
 * 작업들은 take()로 남은 예산을 확인하고, 부족하면 다음 실행으로 넘긴다.
 */
export class Budget {
  used = 0;
  constructor(public readonly limit = 45) {}
  get left(): number {
    return this.limit - this.used;
  }
  /** n개를 쓸 수 있으면 차감하고 true */
  take(n = 1): boolean {
    if (this.used + n > this.limit) return false;
    this.used += n;
    return true;
  }
}
