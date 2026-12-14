// Formato que a tela de saque do app espera para cada solicitação do histórico.
const STATUS = {
  pending: [1, "Pendente"],
  paid: [2, "Pago"],
  approved: [2, "Aprovado"],
  rejected: [3, "Recusado"],
  cancelled: [3, "Cancelado"],
  canceled: [3, "Cancelado"],
};

export function mapWithdrawHistory(items) {
  return (Array.isArray(items) ? items : []).map((wd) => {
    const st = STATUS[String(wd?.status || "").toLowerCase()] || [1, wd?.status || "Pendente"];
    const amount = Number(wd?.amount ?? wd?.value ?? wd?.amountCents ?? 0);
    return {
      ...wd,
      id: wd?.id,
      requestDate: wd?.requestDate || wd?.createdAt || null,
      amount: Number.isFinite(amount) ? amount : 0,
      statusId: wd?.statusId ?? st[0],
      statusName: wd?.statusName || st[1],
      authorizationCode: String(wd?.authorizationCode || wd?.id || ""),
    };
  });
}
