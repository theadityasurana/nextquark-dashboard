import { describe, expect, it } from 'vitest'
import { dodoPaymentEvents, money, paymentNotification, purchaseLabel, razorpayPaymentEvents } from './admin-events'

describe('payment push', () => {
  it('labels purchases', () => {
    expect(purchaseLabel('pro', 'monthly')).toBe('Pro · monthly')
    expect(purchaseLabel('trial', 'biweekly')).toBe('Trial · every 14 days')
    expect(purchaseLabel('lifetime', 'once')).toBe('Lifetime')
    expect(purchaseLabel('topup', null, '25')).toBe('25 credits')
  })
  it('formats money', () => {
    expect(money(884.12, 'INR')).toBe('₹884.12')
    expect(money(15000, 'INR')).toBe('₹15,000')
    expect(money(10.61, 'USD')).toBe('$10.61')
  })
  it('reads Dodo webhook rows', () => {
    const [p] = dodoPaymentEvents([{ received_at: '2026-12-09T18:37:28Z', payload: { data: {
      payment_id: 'pay_1', total_amount: 88412, currency: 'INR', customer: { name: 'Sarvesh S' },
      billing: { country: 'IN' }, metadata: { plan: 'pro', period: 'monthly', user_id: 'u1' } } } }])
    expect(p).toMatchObject({ id: 'pay_1', amount: 884.12, currency: 'INR', name: 'Sarvesh S', label: 'Pro · monthly', processor: 'Dodo' })
    expect(paymentNotification(p).title).toBe('💸 ₹884.12 received')
    expect(paymentNotification(p).body).toBe('Sarvesh S · Pro · monthly · Dodo')
  })
  it('reads Razorpay rows', () => {
    const [p] = razorpayPaymentEvents([{ payment_id: 'pay_r', user_id: 'u2', kind: 'subscription', plan: 'starter', period: 'monthly',
      charge_type: 'renewal', amount: 49900, currency: 'INR', email: 'a@b.c', created_at: '2026-12-10T00:00:00Z' }])
    expect(paymentNotification(p)).toMatchObject({ title: '💸 ₹499 received', body: 'a@b.c · Starter · monthly (renewal) · Razorpay', tag: 'pay-pay_r' })
  })
})
