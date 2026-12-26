import { describe, expect, it } from 'vitest';
import { positionUnrealizedReturn } from '@/lib/portfolio-math';

describe('unrealized return on the remaining open cost basis',()=>{
    it('calculates gain and loss from IBKR market value and FIFO P&L, not from rounded price',()=>{
        expect(positionUnrealizedReturn({value:100,unrealized:20,valueBase:100,unrealizedBase:20})).toBe(25);
        expect(positionUnrealizedReturn({value:80,unrealized:-20,valueBase:80,unrealizedBase:-20})).toBe(-20);
        expect(positionUnrealizedReturn({value:100,unrealized:0,valueBase:100,unrealizedBase:0})).toBe(0);
    });
    it('keeps the correct gain/loss sign for shorts and options, with value already including multiplier',()=>{
        expect(positionUnrealizedReturn({value:-80,unrealized:20,valueBase:-80,unrealizedBase:20})).toBe(20);
        expect(positionUnrealizedReturn({value:-120,unrealized:-20,valueBase:-120,unrealizedBase:-20})).toBe(-20);
        expect(positionUnrealizedReturn({value:2000,unrealized:400,valueBase:2000,unrealizedBase:400})).toBe(25);
    });
    it('uses same-currency reported amounts when base conversion is absent and never invents a zero cost',()=>{
        expect(positionUnrealizedReturn({value:120,unrealized:20,valueBase:null,unrealizedBase:null})).toBe(20);
        expect(positionUnrealizedReturn({value:20,unrealized:20,valueBase:20,unrealizedBase:20})).toBeNull();
        expect(positionUnrealizedReturn({value:null,unrealized:20,valueBase:null,unrealizedBase:20})).toBeNull();
    });
});
