import { describe, expect, it } from 'vitest'
import { TICKERS, suggestTickers } from './tickers'
import { isValidSymbol } from './market'

describe('suggestTickers', () => {
  it('returns nothing for an empty query', () => {
    expect(suggestTickers('   ')).toEqual([])
  })

  it('ranks exact and prefix symbol matches first', () => {
    const symbols = suggestTickers('goog').map((ticker) => ticker.symbol)
    expect(symbols).toEqual(['GOOG', 'GOOGL'])
    expect(suggestTickers('ms')[0].symbol).toBe('MS')
    expect(suggestTickers('ms')[1].symbol).toBe('MSFT')
  })

  it('matches company names', () => {
    expect(suggestTickers('microsoft').map((ticker) => ticker.symbol)).toEqual(['MSFT'])
    expect(suggestTickers('apple')[0].symbol).toBe('AAPL')
    const vanguard = suggestTickers('s&p 500').map((ticker) => ticker.symbol)
    expect(vanguard).toEqual(['SPY', 'VOO'])
  })

  it('ranks name prefixes ahead of other matches', () => {
    const symbols = suggestTickers('tesla').map((ticker) => ticker.symbol)
    expect(symbols).toEqual(['TSLA'])
    expect(suggestTickers('nv').map((ticker) => ticker.symbol)).toEqual(['NVDA', 'QQQ'])
    const meta = suggestTickers('me').map((ticker) => ticker.symbol)
    expect(meta.slice(0, 2)).toEqual(['META', 'MRK'])
  })

  it('skips excluded symbols and respects the limit', () => {
    expect(suggestTickers('msft', ['msft'])).toEqual([])
    expect(suggestTickers('a', [], 3)).toHaveLength(3)
  })

  it('only ships valid, unique symbols', () => {
    const symbols = TICKERS.map((ticker) => ticker.symbol)
    expect(new Set(symbols).size).toBe(symbols.length)
    expect(symbols.every(isValidSymbol)).toBe(true)
  })
})
