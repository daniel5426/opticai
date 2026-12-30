import { useTranslation } from 'react-i18next'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useListPlacement } from '@/hooks/useListPlacement'
import { Input } from './input'
import { Button } from './button'
import { Card } from './card'
import { FieldClearButton, clearableField } from './field-clear-button'
import { cn } from '@/utils/tailwind'
import { IconChevronDown, IconCheck } from '@tabler/icons-react'
import israelCities from '@/utils/israel_cities.json'

interface CityLookupInputProps {
  value?: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  disabled?: boolean
  dir?: 'rtl' | 'ltr'
}

export function CityLookupInput({
  value = '',
  onChange,
  placeholder = 'בחר או הקלד...',
  className = '',
  disabled = false,
  dir: suppliedDir
}: CityLookupInputProps) {
  const { i18n } = useTranslation()
  const dir = suppliedDir ?? i18n.dir()
  const [isOpen, setIsOpen] = useState(false)
  const [inputValue, setInputValue] = useState(value)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const placement = useListPlacement(isOpen, containerRef, listRef, { dir })
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1)

  const options = useMemo(() => {
    if (Array.isArray(israelCities)) {
      return (israelCities as string[]).map((name, idx) => ({ id: idx, name }))
    }
    return [] as { id: number, name: string }[]
  }, [])

  const filteredOptions = useMemo(() => {
    const term = (inputValue || '').toLowerCase()
    if (!term) return options
    return options.filter(o => o.name.toLowerCase().includes(term))
  }, [inputValue, options])

  useEffect(() => {
    setInputValue(value)
  }, [value])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (containerRef.current && !containerRef.current.contains(target) && !listRef.current?.contains(target)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    if (highlightedIndex < 0) return
    const el = listRef.current?.querySelector(
      `[data-index="${highlightedIndex}"]`
    ) as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex, isOpen])

  const showClear = Boolean(inputValue) && !disabled

  const changeText = (newValue: string) => {
    setInputValue(newValue)
    onChange(newValue)
    // Keep dropdown visible while typing to reflect filtering; does not auto-open on mere focus/click
    setIsOpen(true)
  }

  const handleOptionSelect = (name: string) => {
    setInputValue(name)
    onChange(name)
    setIsOpen(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      setIsOpen(false)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!isOpen) {
        setIsOpen(true)
        setHighlightedIndex(0)
        return
      }
      if (filteredOptions.length === 0) return
      setHighlightedIndex((prev) => {
        const next = Math.min((prev < 0 ? -1 : prev) + 1, filteredOptions.length - 1)
        return next
      })
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!isOpen || filteredOptions.length === 0) return
      setHighlightedIndex((prev) => {
        const base = prev < 0 ? 0 : prev
        const next = Math.max(base - 1, 0)
        return next
      })
      return
    }
    if (e.key === 'Home') {
      if (!isOpen || filteredOptions.length === 0) return
      e.preventDefault()
      setHighlightedIndex(0)
      return
    }
    if (e.key === 'End') {
      if (!isOpen || filteredOptions.length === 0) return
      e.preventDefault()
      setHighlightedIndex(filteredOptions.length - 1)
      return
    }
    if (e.key === 'Enter') {
      if (isOpen && highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
        e.preventDefault()
        handleOptionSelect(filteredOptions[highlightedIndex].name)
      }
      return
    }
    if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault()
        setIsOpen(false)
        setHighlightedIndex(-1)
      }
      return
    }
  }

  return (
    <div ref={containerRef} className={`relative ${className}`} dir={dir}>
      <div className={clearableField.container}>
        <Input
          ref={inputRef}
          value={inputValue}
          onChange={(e) => changeText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          dir={dir}
          className={cn("text-start pe-7 disabled:opacity-100 disabled:cursor-default", showClear && clearableField.input)}
        />
        {showClear && <FieldClearButton fieldRef={inputRef} onClear={() => changeText('')} className={clearableField.clear} />}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("absolute end-0 top-0 h-full w-7 hover:bg-transparent", showClear && clearableField.arrow)}
          // Tab goes from field to field; the down arrow opens the list from the keyboard.
          tabIndex={-1}
          onClick={() => setIsOpen(!isOpen)}
          disabled={disabled}
        >
          <IconChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </Button>
      </div>

      {isOpen && createPortal(
        <Card ref={listRef} dir={dir} className="gap-1 z-[9999] p-1 shadow-lg border overflow-auto" style={{ ...placement, scrollbarWidth: 'none' }}>
          {filteredOptions.length === 0 ? (
            <div className="px-2 py-0.5 text-center text-muted-foreground">אין תוצאות</div>
          ) : (
            <>
              {filteredOptions.map((option, idx) => (
                <div
                  key={option.id}
                  data-index={idx}
                  className={`flex gap-1 items-center px-2 py-1 cursor-pointer rounded-sm ${idx === highlightedIndex ? 'bg-accent' : 'hover:bg-accent'}`}
                  onClick={() => handleOptionSelect(option.name)}
                >
                  <span className="text-start text-sm flex-1">{option.name}</span>
                  <div className="flex items-center">
                    {(option.name === inputValue || idx === highlightedIndex) && (
                      <IconCheck className="h-4 w-4 text-primary ms-1" />
                    )}
                  </div>

                </div>
              ))}
            </>
          )}
        </Card>,
        document.body
      )}
    </div>
  )
}


